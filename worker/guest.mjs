import { handleAiUpdate } from './assistant.mjs';
import { recordBotAudit } from './bot-audit.mjs';
import { createReplyStream } from './reply-stream.mjs';

const guestStatement = (env, sql, ...values) => env.DB.prepare(sql).bind(...values);

// Guest chat IDs can coincide with an ordinary bot chat. Never send to them via
// sendMessage or mix their history/proposals with the bot's own conversations.
export async function handleGuestUpdate(update, env, services) {
  const message = update?.guest_message;
  if (!message || typeof message.guest_query_id !== 'string' || !message.guest_query_id
    || !Number.isSafeInteger(message.from?.id) || message.from.id <= 0 || message.from.is_bot
    || !Number.isSafeInteger(message.chat?.id) || !['private', 'group', 'supergroup'].includes(message.chat.type)) return false;
  const actorId = String(message.from.id);
  const scope = `guest:${message.chat.type}:${message.chat.id}:${message.message_thread_id ?? 0}`;
  const claimed = await guestStatement(env, `INSERT INTO ai_guest_requests(query_id,created_at)
    VALUES(?,?) ON CONFLICT DO NOTHING RETURNING query_id`, message.guest_query_id, Date.now()).first();
  if (!claimed) {await recordBotAudit(env,'duplicate',{stage:'guest_query'});return true;}
  // Guest queries only allow one initial reply. Acknowledge before the external
  // planner call, then edit that reply so an API stall never looks like silence.
  const started = await services.telegram('answerGuestQuery', {
    guest_query_id: message.guest_query_id,
    result: { type: 'article', id: crypto.randomUUID(), title: 'Letovo.Fit',
      input_message_content: { message_text: 'Обрабатываю запрос…', disable_web_page_preview: true } },
  });
  const inlineId = started.result?.inline_message_id;
  if (!started.ok || typeof inlineId !== 'string' || !inlineId) {
    console.warn('Guest answer rejected', started.error_code ?? 'missing_message_id');
    return true;
  }
  await guestStatement(env, `INSERT INTO ai_guest_messages(inline_message_id,actor_id,scope,expires_at)
    VALUES(?,?,?,?) ON CONFLICT(inline_message_id) DO NOTHING`, inlineId, actorId, scope, Date.now() + 15 * 60_000).run();
  const replies = [];
  const stream=createReplyStream({telegram:services.telegram,previewTelegram:services.preview,inlineMessageId:inlineId});
  const guestServices = {
    ...services,
    card: undefined,
    progress:text=>stream.progress(text),
    partial:text=>stream.partial(text),
    snapshot: async (...args) => ({ ...await services.snapshot(...args),
      replyContext: String(message.reply_to_message?.text ?? message.reply_to_message?.caption ?? '').slice(0, 2000) }),
    send: async (chatId, text, options = {}) => {
      if (String(chatId) !== scope) throw new Error('Guest destination mismatch');
      replies.push({ text, options });
      return { ok: true };
    },
    telegram: async (method, payload) => {
      if (method !== 'getFile') throw new Error('Unsupported guest message operation');
      return services.telegram(method, payload);
    },
  };
  // Telegram only delivers explicitly summoned guest messages. The synthetic
  // mention also admits replies which naturally contain no new @mention.
  await handleAiUpdate({ update_id: update.update_id, message: {
    ...message, text: `@LetovoFitBot ${message.text ?? message.caption ?? ''}`,
    chat: { id: scope, type: 'supergroup' },
  } }, env, guestServices);
  if (!replies.length) return true; // duplicate update, already handled
  const keyboard = replies.flatMap(reply => reply.options.reply_markup?.inline_keyboard ?? []).slice(0, 20);
  const result = await stream.finish(replies.map(reply=>reply.text).join('\n\n'),{reply_markup:{inline_keyboard:keyboard}});
  if (!result?.ok) {
    console.warn('Guest answer rejected', result?.error_code ?? 'unknown');
    return true;
  }
  console.info('Guest answer sent');
  return true;
}

export async function handleGuestCallback(callback, env, services) {
  if (!callback?.inline_message_id || !String(callback.data ?? '').startsWith('ai:')) return false;
  const row = await guestStatement(env, `SELECT actor_id,scope FROM ai_guest_messages
    WHERE inline_message_id=? AND expires_at>?`, callback.inline_message_id, Date.now()).first();
  if (!row || row.actor_id !== String(callback.from?.id)) {
    await services.telegram('answerCallbackQuery', { callback_query_id: callback.id,
      text: 'Эта кнопка предназначена автору запроса или уже устарела.', show_alert: true });
    return true;
  }
  const guestServices = {
    ...services, card: undefined,
    send: async () => { throw new Error('Guest callback cannot send private messages'); },
    telegram: async (method, payload) => {
      if (method === 'answerCallbackQuery') return services.telegram(method, payload);
      if (method === 'editMessageText') {
        const { chat_id, message_id, ...edit } = payload;
        return services.telegram(method, { ...edit, inline_message_id: callback.inline_message_id });
      }
      throw new Error('Unsupported guest callback operation');
    },
  };
  await handleAiUpdate({ callback_query: { ...callback,
    message: { chat: { id: row.scope, type: 'supergroup' } } } }, env, guestServices);
  return true;
}
