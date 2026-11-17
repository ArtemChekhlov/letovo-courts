import { handleApi, sendBotMessage, sendReminders } from './api.mjs';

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

async function telegramWebhook(request, env) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const authorized = sameSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), env.TELEGRAM_WEBHOOK_SECRET);
  if (!authorized) return new Response(null, { status: 403 });
  const update = await request.json().catch(() => null);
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

async function runReminders(request, env) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const expected = env.REMINDER_TRIGGER_SECRET ? `Bearer ${env.REMINDER_TRIGGER_SECRET}` : null;
  if (!sameSecret(request.headers.get('Authorization'), expected)) return new Response(null, { status: 403 });
  return Response.json(await sendReminders(env));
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
    fetch(request, env) {
      const { pathname } = new URL(request.url);
      if (pathname === '/api/telegram') return telegramWebhook(request, env);
      if (pathname === '/api/reminders') return runReminders(request, env);
      if (pathname.startsWith('/api/')) return handleApi(request, env);
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
      }
      return serveAsset(pathname, assets, request.method);
    },
    scheduled(event, env, ctx) {
      ctx.waitUntil(sendReminders(env, event.scheduledTime));
    },
  };
}
