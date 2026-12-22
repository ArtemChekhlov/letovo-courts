import { handleWeatherRequest } from './weather.mjs';
import { assistantServices, handleGameCardCallback, callTelegramBotApi, handleApi, respondAttendanceFromBot, reviewJoinFromBot, reviewWaitlistFromBot, runWaitlist, sendBotMessage, sendReminders } from './api.mjs';
import { handleAiUpdate, runAiGroupSuggestions } from './assistant.mjs';
import { handleInlineQuery } from './inline.mjs';
import { handleGuestUpdate, handleGuestCallback } from './guest.mjs';
import { beginBotAudit, recordBotAudit, finishBotAudit } from './bot-audit.mjs';
import { withPrivateReplyStream } from './reply-stream.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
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
  const action = typeof callback.data === 'string' && /^(join|wait|rsvp):([adyn]):([0-9a-f-]{36})(?::(\d{1,5}))?$/.exec(callback.data);
  const sender = callback.from?.id;
  if (!action || typeof callback.id !== 'string' || !Number.isSafeInteger(sender) || sender <= 0) {
    return new Response(null, { status: 204 });
  }
  const [, kind, decision, requestId, revisionText] = action;
  if (kind === 'rsvp' ? !['y', 'n'].includes(decision) : !['a', 'd'].includes(decision)) return new Response(null, { status: 204 });
  const review = kind === 'rsvp' ? respondAttendanceFromBot : kind === 'wait' ? reviewWaitlistFromBot : reviewJoinFromBot;
  if (kind !== 'rsvp' && revisionText !== undefined) return new Response(null, { status: 204 });
  const result = await review(env, String(sender), requestId, decision === 'a' || decision === 'y', ctx,
    revisionText === undefined ? undefined : Number(revisionText));
  await recordBotAudit(env,'action_result',{kind,decision,ok:result.ok,text:result.text});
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
  if (env.TELEGRAM_MODE === 'polling' || env.TELEGRAM_MODE === 'off') return new Response(null, { status: 404 });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const authorized = sameSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), env.TELEGRAM_WEBHOOK_SECRET);
  if (!authorized) return new Response(null, { status: 403 });
  const update = await request.json().catch(() => null);
  return dispatchTelegramUpdate(update, env, ctx);
}

// Both transports share audit, deduplication, callbacks and permission checks.
export async function dispatchTelegramUpdate(update, env, ctx) {
  const audit = await beginBotAudit(env,update);
  if(audit) env={...env,BOT_AUDIT:audit};
  let httpStatus=500;
  try {
    const response=await telegramDispatch(update,env,ctx);
    httpStatus=response.status;
    return response;
  } catch(error) {
    await recordBotAudit(env,'failure',{stage:'webhook',error:error?.name});
    throw error;
  } finally {await finishBotAudit(env,httpStatus);}
}

async function telegramDispatch(update,env,ctx) {
  if (update?.guest_message) {
    const job = handleGuestUpdate(update, env, assistantServices(env));
    if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(job);
    await job;
    return new Response(null, { status: 204 });
  }
  if (update?.callback_query?.inline_message_id && String(update.callback_query.data ?? '').startsWith('ai:')) {
    await handleGuestCallback(update.callback_query, env, assistantServices(env));
    return new Response(null, { status: 204 });
  }
  if (update?.inline_query) {
    await handleInlineQuery(update.inline_query, env).catch((error) => console.warn('Inline query failed', error?.name));
    return new Response(null, { status: 204 });
  }
  if (update?.callback_query && String(update.callback_query.data ?? '').startsWith('gc:')) {
    await handleGameCardCallback(update.callback_query,env);
    return new Response(null,{status:204});
  }
  if (update?.callback_query && !String(update.callback_query.data ?? '').startsWith('ai:')) return telegramBookingCallback(update.callback_query, env, ctx);
  // Keep the request alive while the planner works: waitUntil is capped at 30s.
  // update_id is claimed before planning, so Telegram retries cannot repeat an action.
  const services=withPrivateReplyStream(assistantServices(env),update?.message);
  const job = handleAiUpdate(update, env, services).catch((error) => console.warn('Assistant update failed', error?.name))
    .finally(()=>services.closeStream?.());
  if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(job);
  await job;
  return new Response(null, { status: 204 });
}

export async function checkTelegramConnection(env, origin) {
  if (env.TELEGRAM_MODE === 'polling' || env.TELEGRAM_MODE === 'off') return { status: env.TELEGRAM_MODE };
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) return { status: 'missing_config' };
  try {
    const me = await callTelegramBotApi(env, 'getMe', {});
    if (!me.ok) return { status: 'invalid_token', code: me.error_code };
    const username = String(me.result?.username ?? '');
    if (username.toLowerCase() !== 'letovofitbot') return { status: 'wrong_bot', username, botId: me.result?.id };
    const hook = await callTelegramBotApi(env, 'getWebhookInfo', {});
    if (!hook.ok) return { status: 'webhook_check_failed', code: hook.error_code };
    const url = new URL('/api/telegram', origin).href;
    const allowed = hook.result?.allowed_updates ?? [];
    if (me.result?.supports_guest_queries !== true || me.result?.supports_inline_queries === true || !allowed.includes('guest_message')) {
      const settings = await callTelegramBotApi(env, 'setMySettings', {
        supports_guest_queries: true, supports_inline_queries: false, callback_query_mode: 'auto',
      });
      if (!settings.ok) return { status: 'guest_setup_failed', code: settings.error_code };
    }
    if (hook.result?.url !== url || !allowed.includes('message') || !allowed.includes('callback_query')
      || !allowed.includes('inline_query') || !allowed.includes('guest_message')) {
      const result = await callTelegramBotApi(env, 'setWebhook', {
        url, secret_token: env.TELEGRAM_WEBHOOK_SECRET,
        allowed_updates: ['message', 'callback_query', 'inline_query', 'guest_message'], drop_pending_updates: false,
      });
      return { status: result.ok ? 'webhook_restored' : 'webhook_restore_failed', username, guestMode: 'enabled', inlineMode: 'disabled', code: result.ok ? undefined : result.error_code };
    }
    const pending = hook.result?.pending_update_count ?? 0;
    return { status: pending && hook.result?.last_error_message ? 'delivery_warning' : 'connected', username,
      guestMode: 'enabled', inlineMode: 'disabled', pending,
      deliveryError: pending ? hook.result?.last_error_message?.slice(0, 180) : undefined };
  } catch (error) {
    return { status: 'telegram_unreachable', error: error?.name ?? 'Error' };
  }
}

async function runReminders(request, env) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const expected = env.REMINDER_TRIGGER_SECRET ? `Bearer ${env.REMINDER_TRIGGER_SECRET}` : null;
  if (!sameSecret(request.headers.get('Authorization'), expected)) return new Response(null, { status: 403 });
  const connection = await checkTelegramConnection(env, new URL(request.url).origin);
  console.info('Telegram connection', JSON.stringify(connection));
  const [counts] = await Promise.all([sendReminders(env), runWaitlist(env), runAiGroupSuggestions(env, assistantServices(env))]);
  return Response.json({ ...counts, telegram: connection });
}

function serveAsset(pathname, assets, method) {
  const path = pathname === '/' ? '/index.html' : pathname;
  const asset = Object.hasOwn(assets, path) ? assets[path] : null;
  if (asset == null) return new Response('Страница не найдена', { status: 404 });
  const binary = typeof asset === 'object' && typeof asset.base64 === 'string';
  const type = binary ? asset.type : types[path.slice(path.lastIndexOf('.'))];
  const body = binary ? Uint8Array.from(atob(asset.base64), c => c.charCodeAt(0)) : asset;
  return new Response(method === 'HEAD' ? null : body, {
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
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === '/api/weather') return handleWeatherRequest(request);
      if (pathname === '/api/telegram') return telegramWebhook(request, env, ctx);
      if (pathname === '/api/reminders') return runReminders(request, env);
      if (pathname.startsWith('/api/')) return handleApi(request, env, ctx);
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
      }
      const dashboard = pathname === '/dashboard' || (pathname === '/' && searchParams.get('tgWebAppStartParam') === 'usage');
      const path = dashboard ? '/dashboard.html' : pathname;
      if (typeof assets === 'function') return assets(path, request);
      return serveAsset(path, assets, request.method);
    },
    scheduled(event, env, ctx) {
      ctx.waitUntil(sendReminders(env, event.scheduledTime));
      ctx.waitUntil(runWaitlist(env));
      ctx.waitUntil(runAiGroupSuggestions(env, assistantServices(env), event.scheduledTime));
    },
  };
}
