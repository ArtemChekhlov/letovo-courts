import { makeWorker } from '../worker/index.mjs';
import { pruneAssistantData } from '../worker/assistant.mjs';
import { databasePath, openDatabase } from './sqlite.mjs';
import { httpServer, servePublic } from './http.mjs';
import { pollingInbox, pollTelegram, telegramStatus, telegramTransport } from './telegram.mjs';

export function settings(source) {
  const port = Number(source.PORT ?? 4179);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Проверь PORT');
  const mode = source.TELEGRAM_MODE || 'off';
  if (!['off', 'webhook', 'polling'].includes(mode)) throw new Error('TELEGRAM_MODE должен быть off, webhook или polling');
  const token = source.TELEGRAM_BOT_TOKEN?.trim();
  if (mode !== 'off' && !/^\d+:[a-z0-9_-]+$/i.test(token ?? '')) throw new Error('Проверь TELEGRAM_BOT_TOKEN');
  const botId = source.TELEGRAM_BOT_ID?.trim() || token?.split(':')[0];
  if (botId && (!/^\d+$/.test(botId) || (token && !token.startsWith(botId + ':')))) throw new Error('Проверь TELEGRAM_BOT_ID');
  const env = { TELEGRAM_MODE: mode, TELEGRAM_BOT_ID: botId, USAGE_ADMIN_IDS: source.USAGE_ADMIN_IDS };
  let origin = 'http://127.0.0.1:' + port;
  if (mode === 'webhook') {
    try {
      const publicUrl = new URL(source.COURTS_ORIGIN);
      if (publicUrl.protocol !== 'https:' || publicUrl.href !== publicUrl.origin + '/') throw new Error();
      origin = publicUrl.origin;
    } catch { throw new Error('Укажи COURTS_ORIGIN в формате https://example.org'); }
    if (!/^[a-zA-Z0-9_-]{1,256}$/.test(source.TELEGRAM_WEBHOOK_SECRET ?? '')) throw new Error('Проверь TELEGRAM_WEBHOOK_SECRET');
    env.TELEGRAM_WEBHOOK_SECRET = source.TELEGRAM_WEBHOOK_SECRET;
  }
  if (mode !== 'off') {
    env.TELEGRAM_BOT_TOKEN = token;
    env.LETOVO_API_KEY = source.LETOVO_API_KEY;
    env.WEATHER_ENABLED = source.WEATHER_ENABLED;
    env.REMINDERS_ENABLED = source.REMINDERS_ENABLED;
  }
  return { origin, port, path: databasePath(source), env, proxy: mode === 'off' ? undefined : source.TELEGRAM_PROXY_URL };
}

export function backgroundTasks() {
  const jobs = new Set();
  return {
    waitUntil(promise) {
      const job = Promise.resolve(promise).catch(error => console.error('Ошибка фоновой задачи', error?.name))
        .finally(() => jobs.delete(job));
      jobs.add(job);
    },
    async drain() { while (jobs.size) await Promise.all([...jobs]); },
  };
}

export async function start(config, transport = telegramTransport(config.proxy)) {
  const { env: options, port, origin } = config;
  const env = { ...options, TELEGRAM_FETCH: transport.fetch };
  const stop = new AbortController();
  const ctx = backgroundTasks();
  const worker = makeWorker(servePublic);
  let db, server, timer, cleanup, polling, minute;
  function disableBot() {
    clearInterval(timer);
    env.TELEGRAM_MODE = 'off';
    delete env.TELEGRAM_BOT_TOKEN;
    delete env.TELEGRAM_WEBHOOK_SECRET;
  }
  async function close() {
    clearInterval(timer);
    clearInterval(cleanup);
    stop.abort();
    const closing = server?.listening ? new Promise(resolve => server.close(resolve)) : null;
    await Promise.allSettled([closing, polling, minute]);
    await ctx.drain();
    try { await transport.close(); } finally { db?.close(); }
  }
  try {
    const store = openDatabase(config.path);
    db = store.db;
    env.DB = store.DB;
    if (env.TELEGRAM_MODE !== 'off') {
      // Read-only preflight. Do not take over a bot running on another host.
      const info = await telegramStatus(env, origin).catch(() => ({ status: 'unreachable' }));
      if (info.status !== 'ready') {
        console.error('Бот отключён до перезапуска. Проверь npm run telegram:check', info.status);
        disableBot();
      }
    }
    const health = db.prepare('SELECT 1 FROM courts_migrations LIMIT 1');
    server = httpServer(origin, request => {
      const path = new URL(request.url).pathname;
      if (path === '/healthz' && request.method === 'GET') {
        return health.get() ? Response.json({ ok: true }) : new Response(null, { status: 503 });
      }
      // The local scheduler has no remote trigger or webhook repair route.
      if (path === '/api/reminders') return new Response(null, { status: 404 });
      return worker.fetch(request, env, ctx);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    const tick = () => {
      if (minute || stop.signal.aborted || !env.TELEGRAM_BOT_TOKEN || env.REMINDERS_ENABLED !== '1') return minute;
      const tasks = backgroundTasks();
      worker.scheduled({ scheduledTime: Date.now() }, env, tasks);
      minute = tasks.drain().finally(() => { minute = undefined; });
      return minute;
    };
    const schedule = () => {
      if (timer || stop.signal.aborted || !env.TELEGRAM_BOT_TOKEN || env.REMINDERS_ENABLED !== '1') return;
      timer = setInterval(tick, 60_000);
      tick();
    };
    // Retention is independent of reminders and of connectivity to Telegram.
    const prune = async () => {
      const now = Date.now();
      db.prepare('DELETE FROM courts_inbox WHERE received_at<=?').run(now - 86_400_000);
      if (!timer || env.TELEGRAM_MODE === 'off') await pruneAssistantData(env, now);
    };
    const expire = () => ctx.waitUntil(prune());
    cleanup = setInterval(expire, 60 * 60_000);
    if (env.TELEGRAM_MODE === 'polling') {
      // The webhook check cannot detect a second poller. Wait for the first
      // successful getUpdates before enabling proactive notifications.
      polling = pollTelegram({ env, inbox: pollingInbox(db, env.TELEGRAM_BOT_ID), ctx, signal: stop.signal,
        onFatal: disableBot, onReady: schedule })
        .catch(error => {
          disableBot();
          console.error('Polling остановлен', error?.name);
        });
    } else {
      schedule();
    }
    expire();
    return { port: server.address().port, get mode() { return env.TELEGRAM_MODE; }, close, tick };
  } catch (error) {
    await close();
    throw error;
  }
}
