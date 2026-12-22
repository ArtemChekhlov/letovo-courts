import { setTimeout as delay } from 'node:timers/promises';
import { ProxyAgent, fetch as proxyFetch } from 'undici';
import { callTelegramBotApi } from '../worker/api.mjs';
import { dispatchTelegramUpdate } from '../worker/index.mjs';

const allowedUpdates = ['message', 'callback_query', 'inline_query', 'guest_message'];
const day = 86_400_000;

// This is also usable in an existing Node wrapper. Never install a global dispatcher:
// the weather provider, the school API and ordinary HTTP traffic keep their own routes.
export function telegramTransport(proxyUrl) {
  let dispatcher;
  if (proxyUrl) {
    try {
      const url = new URL(proxyUrl);
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname
        || url.pathname !== '/' || url.search || url.hash) throw new Error();
      dispatcher = new ProxyAgent({ uri: url.href, connections: 12 });
    } catch { throw new Error('Проверь TELEGRAM_PROXY_URL. Нужен адрес HTTP(S)-прокси без пути и параметров'); }
  }
  return {
    async fetch(target, options = {}) {
      const url = new URL(target);
      if (url.origin !== 'https://api.telegram.org' || url.username || url.password) {
        throw new Error('Транспорт доступен только для Telegram Bot API');
      }
      const init = { ...options, redirect: 'error' };
      return dispatcher ? proxyFetch(url, { ...init, dispatcher }) : fetch(url, init);
    },
    async close() { await dispatcher?.close(); },
  };
}

export async function telegramStatus(env, origin) {
  if (!env.TELEGRAM_BOT_TOKEN) return { status: 'off' };
  const me = await callTelegramBotApi(env, 'getMe', {});
  if (!me.ok) return { status: 'bot_error', code: me.error_code };
  if (me.result?.username?.toLowerCase() !== 'letovofitbot') return { status: 'wrong_bot' };
  const hook = await callTelegramBotApi(env, 'getWebhookInfo', {});
  if (!hook.ok) return { status: 'webhook_error', code: hook.error_code };
  const { url, allowed_updates: allowed, pending_update_count: pending = 0 } = hook.result;
  const conflict = env.TELEGRAM_MODE === 'polling' ? Boolean(url) : url !== new URL('/api/telegram', origin).href;
  return {
    status: conflict ? 'webhook_conflict' : 'ready',
    pending,
    guest: me.result.supports_guest_queries === true,
    missingUpdates: url && Array.isArray(allowed) ? allowedUpdates.filter(type => !allowed.includes(type)) : [],
  };
}

// Persist only unprocessed updates. Commit the batch and its offset together
// BEFORE asking Telegram for more so an interrupted request never loses a booking.
export function pollingInbox(db, botId) {
  const offset = db.prepare('SELECT next_offset FROM courts_polling WHERE bot_id=? AND updated_at>?');
  const save = db.prepare(`INSERT INTO courts_polling VALUES (?,?,?) ON CONFLICT(bot_id)
    DO UPDATE SET next_offset=excluded.next_offset,updated_at=excluded.updated_at`);
  const add = db.prepare('INSERT OR IGNORE INTO courts_inbox(bot_id,id,payload,received_at) VALUES(?,?,?,?)');
  const pending = db.prepare('SELECT id,payload FROM courts_inbox WHERE bot_id=? AND retry_at<=? ORDER BY received_at,id LIMIT 16');
  const count = db.prepare('SELECT count(*) n FROM courts_inbox WHERE bot_id=?');
  const done = db.prepare('DELETE FROM courts_inbox WHERE bot_id=? AND id=?');
  const retry = db.prepare('UPDATE courts_inbox SET failures=failures+1, retry_at=?+min(60000,1000*(1<<min(failures,6))) WHERE bot_id=? AND id=?');
  const expire = db.prepare('DELETE FROM courts_inbox WHERE received_at<=?');
  return {
    offset(now) { return offset.get(botId, now - 6 * day)?.next_offset ?? 0; },
    size() { return count.get(botId).n; },
    ready(now) { return pending.all(botId, now); },
    expire(now) { expire.run(now - day); },
    done(id) { done.run(botId, id); },
    retry(id, now) { retry.run(now, botId, id); },
    store(updates, now) {
      if (!updates.length) return;
      db.exec('BEGIN IMMEDIATE');
      try {
        const previous = this.offset(now);
        let next = previous;
        for (const update of updates) {
          const id = update.update_id;
          if (!Number.isSafeInteger(id) || id < 0 || !Number.isSafeInteger(id + 1)) throw new Error('Некорректный номер обновления');
          // A higher ID earlier in this batch must not hide a lower new one.
          if (id < previous) continue;
          add.run(botId, id, JSON.stringify(update), now);
          next = Math.max(next, id + 1);
        }
        if (next > previous) save.run(botId, next, now);
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

export async function pollTelegram({ env, inbox, ctx, signal, dispatch = dispatchTelegramUpdate, onFatal = () => {}, onReady }) {
  const active = new Map();
  // A slow voice request must not block callbacks or the next getUpdates.
  const consume = async () => {
    let nextExpiry = 0;
    while (!signal.aborted) {
      const now = Date.now();
      // Don't acquire a SQLite write lock on every empty queue check.
      if (now >= nextExpiry) {
        inbox.expire(now);
        nextExpiry = now + 60_000;
      }
      if (active.size >= 8) {
        await Promise.race(active.values());
        continue;
      }
      for (const { id, payload } of inbox.ready(now)) {
        if (active.size >= 8) break;
        if (active.has(id)) continue;
        const task = Promise.resolve().then(() => dispatch(JSON.parse(payload), env, ctx))
          .then(response => {
            if (!response.ok) throw new Error();
            inbox.done(id);
          })
          .catch(() => {
            console.warn('Не удалось обработать обновление Telegram. Повторим позже');
            inbox.retry(id, Date.now());
          })
          .finally(() => active.delete(id));
        active.set(id, task);
      }
      await delay(120, undefined, { signal });
    }
  };
  const receive = async () => {
    let failures = 0;
    while (!signal.aborted) {
      const limit = Math.min(20, 100 - inbox.size());
      if (limit <= 0) { await delay(500, undefined, { signal }); continue; }
      let retryAfter = 0;
      try {
        const reply = await callTelegramBotApi(env, 'getUpdates', {
          offset: inbox.offset(Date.now()), timeout: 25, limit, allowed_updates: allowedUpdates,
        }, { signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]) });
        if (!reply.ok) {
          if ([401, 403, 404, 409].includes(reply.error_code)) {
            console.error('Telegram отклонил polling. Проверь токен, webhook и другие экземпляры', reply.error_code);
            onFatal();
            return;
          }
          retryAfter = Number(reply.parameters?.retry_after || 0);
          throw new Error();
        }
        if (!Array.isArray(reply.result)) throw new Error();
        if (signal.aborted) break;
        inbox.store(reply.result, Date.now());
        onReady?.();
        onReady = undefined;
        failures = 0;
      } catch {
        if (signal.aborted) break;
        const seconds = Math.max(retryAfter || 0, Math.min(60, 2 ** Math.min(failures++, 6)));
        console.warn('Нет связи с Telegram. Повтор через %d с', seconds);
        await delay(seconds * 1000, undefined, { signal });
      }
    }
  };
  const stop = new AbortController();
  signal = AbortSignal.any([signal, stop.signal]);
  const jobs = [receive(), consume()];
  try {
    await Promise.race(jobs);
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    stop.abort();
    await Promise.allSettled(jobs);
    await Promise.allSettled(active.values());
  }
}
