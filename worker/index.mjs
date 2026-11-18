import { callTelegramBotApi, handleApi, reviewJoinFromBot, reviewWaitlistFromBot, runWaitlist, sendBotMessage, sendReminders } from './api.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
};

function sameSecret(actual, expected) {
  if (!actual || !expected || actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

async function telegramBookingCallback(callback, env, ctx) {
  const action = typeof callback.data === 'string' && /^(join|wait):([ad]):([0-9a-f-]{36})$/.exec(callback.data);
  const sender = callback.from?.id;
  if (!action || typeof callback.id !== 'string' || !Number.isSafeInteger(sender) || sender <= 0) {
    return new Response(null, { status: 204 });
  }
  const [, kind, decision, requestId] = action;
  const review = kind === 'wait' ? reviewWaitlistFromBot : reviewJoinFromBot;
  const result = await review(env, String(sender), requestId, decision === 'a', ctx);
  const responses = [callTelegramBotApi(env, 'answerCallbackQuery', {
    callback_query_id: callback.id,
    text: result.text,
    show_alert: !result.ok,
  })];
  const message = callback.message;
  if (result.ok && message?.chat?.type === 'private' && message.chat.id === sender && Number.isInteger(message.message_id)) {
    responses.push(callTelegramBotApi(env, 'editMessageReplyMarkup', {
      chat_id: sender, message_id: message.message_id, reply_markup: { inline_keyboard: [] },
    }));
  }
  await Promise.allSettled(responses);
  return new Response(null, { status: 204 });
}

async function telegramWebhook(request, env, ctx) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const authorized = sameSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), env.TELEGRAM_WEBHOOK_SECRET);
  if (!authorized) return new Response(null, { status: 403 });
  const update = await request.json().catch(() => null);
  if (update?.callback_query) return telegramBookingCallback(update.callback_query, env, ctx);
  const message = update?.message;
  if (message?.chat?.type !== 'private' || !/^\/start(?:@\w+)?(?:\s|$)/i.test(message.text ?? '')) {
    return new Response(null, { status: 204 });
  }
  const url = env.MINI_APP_URL || new URL('/', request.url).href;
  const response = await sendBotMessage(env, message.chat.id,
    'Открой «На поле», чтобы забронировать площадку. Напоминания о своих играх можно включить в настройках.', {
      reply_markup: { inline_keyboard: [[{ text: 'Открыть «На поле»', web_app: { url } }]] },
    });
  return new Response(null, { status: response.ok || response.error_code === 403 ? 204 : 502 });
}

async function setupTelegramWebhook(request, env) {
  const setupSecret = env.TELEGRAM_SETUP_SECRET;
  if (!setupSecret) return new Response(null, { status: 404 });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (!sameSecret(request.headers.get('Authorization'), `Bearer ${setupSecret}`)) {
    return new Response(null, { status: 403 });
  }
  if (!env.TELEGRAM_BOT_ID || !env.TELEGRAM_WEBHOOK_SECRET || !env.MINI_APP_URL) {
    return Response.json({ error: 'Missing bot configuration' }, { status: 503 });
  }
  try {
    const bot = await callTelegramBotApi(env, 'getMe', {});
    if (!bot.ok || String(bot.result?.id) !== String(env.TELEGRAM_BOT_ID)) {
      return Response.json({ error: 'Bot identity check failed', telegramCode: bot.error_code }, { status: 502 });
    }
    const url = new URL('/api/telegram', env.MINI_APP_URL).href;
    const current = await callTelegramBotApi(env, 'getWebhookInfo', {});
    if (!current.ok) return Response.json({ error: 'Webhook lookup failed' }, { status: 502 });
    if (current.result?.url && current.result.url !== url) {
      return Response.json({ error: 'Bot already uses another webhook' }, { status: 409 });
    }
    const update = await callTelegramBotApi(env, 'setWebhook', {
      url, secret_token: env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query'],
    });
    if (!update.ok) {
      return Response.json({ error: 'Webhook update failed', telegramCode: update.error_code }, { status: 502 });
    }
    const verified = await callTelegramBotApi(env, 'getWebhookInfo', {});
    return Response.json({
      bot: bot.result.username,
      mainWebApp: Boolean(bot.result.has_main_web_app),
      webhook: verified.result?.url ?? '',
      pending: verified.result?.pending_update_count ?? null,
    }, { status: verified.result?.url === url ? 200 : 502 });
  } catch (error) {
    return Response.json({ error: 'Telegram API unavailable', cause: error?.name }, { status: 502 });
  }
}

async function runReminders(request, env) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const expected = env.REMINDER_TRIGGER_SECRET ? `Bearer ${env.REMINDER_TRIGGER_SECRET}` : null;
  if (!sameSecret(request.headers.get('Authorization'), expected)) return new Response(null, { status: 403 });
  const [counts] = await Promise.all([sendReminders(env), runWaitlist(env)]);
  return Response.json(counts);
}

function serveAsset(pathname, assets, method) {
  const path = pathname === '/' ? '/index.html' : pathname;
  const asset = Object.hasOwn(assets, path) ? assets[path] : null;
  if (asset == null) return new Response('Страница не найдена', { status: 404 });
  const type = types[path.slice(path.lastIndexOf('.'))];
  return new Response(method === 'HEAD' ? null : asset, {
    headers: {
      'Content-Type': type ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function makeWorker(assets) {
  return {
    fetch(request, env, ctx) {
      const { pathname } = new URL(request.url);
      if (pathname === '/api/telegram') return telegramWebhook(request, env, ctx);
      if (pathname === '/api/telegram/setup') return setupTelegramWebhook(request, env);
      if (pathname === '/api/reminders') return runReminders(request, env);
      if (pathname.startsWith('/api/')) return handleApi(request, env, ctx);
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
      }
      return serveAsset(pathname, assets, request.method);
    },
    scheduled(event, env, ctx) {
      ctx.waitUntil(sendReminders(env, event.scheduledTime));
      ctx.waitUntil(runWaitlist(env));
    },
  };
}
