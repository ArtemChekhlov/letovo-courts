import { AI_HISTORY_MESSAGES, AI_HISTORY_TTL_MS, AI_HISTORY_CONTENT_LIMIT } from './assistant-llm.mjs';

const historyStatement = (env, sql, ...values) => env.DB.prepare(sql).bind(...values);

export function sharedHistoryScope(message) {
  const chat = message.chat;
  if (message.guest_query_id) {
    const privateChat = /^guest:private:(\d+):(\d+)$/.exec(String(chat.id));
    if (privateChat) {
      // A -> B identifies B as the peer; B -> A identifies A. Include both
      // participants so they share context without leaking A -> C into it.
      const pair = [String(message.from.id), privateChat[1]].sort();
      return `guest:private:${pair.join(':')}:${privateChat[2]}`;
    }
    const groupChat = /^guest:(?:group|supergroup):(-?\d+):(\d+)$/.exec(String(chat.id));
    return groupChat ? `chat:group:${groupChat[1]}:${groupChat[2]}` : null;
  }
  return ['group', 'supergroup'].includes(chat.type)
    ? `chat:group:${chat.id}:${message.message_thread_id ?? 0}` : null;
}

export function historyAuthor(from) {
  const name = [from.first_name, from.last_name].filter(value => typeof value === 'string').join(' ').trim().slice(0, 100);
  const username = typeof from.username === 'string' ? from.username.replace(/[^a-z0-9_]/ig, '').slice(0, 32) : '';
  return [name, username ? `@${username}` : ''].filter(Boolean).join(' · ') || 'Участник';
}

export async function beginSharedHistory(env, scope, from, text, now) {
  await historyStatement(env, `DELETE FROM ai_chat_history WHERE scope=? AND NOT EXISTS (
    SELECT 1 FROM ai_chat_history recent WHERE recent.scope=? AND recent.updated_at>=?)`, scope, scope, now - AI_HISTORY_TTL_MS).run();
  const row = await historyStatement(env, `INSERT INTO ai_chat_history(scope,actor_id,author_name,user_text,requested_at,updated_at)
    VALUES(?,?,?,?,?,?) RETURNING id`, scope, String(from.id), historyAuthor(from), text.slice(0, AI_HISTORY_CONTENT_LIMIT), now, now).first();
  await historyStatement(env, `DELETE FROM ai_chat_history WHERE scope=? AND id NOT IN (
    SELECT id FROM ai_chat_history WHERE scope=? ORDER BY coalesce(requested_at,updated_at) DESC,id DESC LIMIT ?)`,
  scope, scope, AI_HISTORY_MESSAGES / 2).run();
  return row.id;
}

export async function loadSharedHistory(env, scope, currentId) {
  const { results } = await historyStatement(env, `SELECT * FROM ai_chat_history WHERE scope=? AND id<>?
    ORDER BY coalesce(requested_at,updated_at),id`, scope, currentId).all();
  return results.flatMap(row => [
    { role: 'user', content: row.user_text, actorId: row.actor_id, authorName: row.author_name, createdAt: row.requested_at },
    ...(row.assistant_text ? [{ role: 'assistant', content: row.assistant_text,
      actorId: row.actor_id, authorName: row.author_name, createdAt: row.updated_at }] : []),
  ]).slice(-AI_HISTORY_MESSAGES);
}

export async function finishSharedHistory(env, id, replies, now) {
  await historyStatement(env, 'UPDATE ai_chat_history SET assistant_text=?,updated_at=? WHERE id=?',
    replies.join('\n\n').slice(0, AI_HISTORY_CONTENT_LIMIT) || null, now, id).run();
}
