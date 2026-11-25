import { AI_HISTORY_STORAGE_BYTES, AI_HISTORY_TTL_MS, AI_HISTORY_CONTENT_LIMIT } from './assistant-llm.mjs';
import { trimAiHistory } from './assistant-context.mjs';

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

async function pruneSharedHistory(env,scope) {
  await historyStatement(env,`DELETE FROM ai_chat_history WHERE scope=? AND id IN (
    SELECT id FROM (SELECT id,SUM(length(CAST(coalesce(user_text_full,user_text) AS BLOB))+length(CAST(coalesce(assistant_text,'') AS BLOB))
      +2*length(CAST(author_name AS BLOB))+512) OVER (ORDER BY coalesce(requested_at,updated_at) DESC,id DESC) budget
      FROM ai_chat_history WHERE scope=?) WHERE budget>?)`,scope,scope,AI_HISTORY_STORAGE_BYTES).run();
}
export async function beginSharedHistory(env, scope, from, text, now) {
  await historyStatement(env, `DELETE FROM ai_chat_history WHERE scope=? AND NOT EXISTS (
    SELECT 1 FROM ai_chat_history recent WHERE recent.scope=? AND recent.updated_at>=?)`, scope, scope, now - AI_HISTORY_TTL_MS).run();
  const full=text.slice(0,AI_HISTORY_CONTENT_LIMIT).replace(/[\ud800-\udbff]$/,'');
  const row = await historyStatement(env, `INSERT INTO ai_chat_history(scope,actor_id,author_name,user_text,user_text_full,requested_at,updated_at)
    VALUES(?,?,?,?,?,?,?) RETURNING id`, scope, String(from.id), historyAuthor(from), full.slice(0,2000).replace(/[\ud800-\udbff]$/,''),full, now, now).first();
  await pruneSharedHistory(env,scope);
  return row.id;
}

export async function loadSharedHistory(env, scope, currentId) {
  const { results } = await historyStatement(env, `SELECT * FROM ai_chat_history WHERE scope=? AND id<>?
    ORDER BY coalesce(requested_at,updated_at),id`, scope, currentId).all();
  return trimAiHistory(results.flatMap(row => [
    { role: 'user', content: row.user_text_full??row.user_text, actorId: row.actor_id, authorName: row.author_name, createdAt: row.requested_at },
    ...(row.assistant_text ? [{ role: 'assistant', content: row.assistant_text,
      actorId: row.actor_id, authorName: row.author_name, createdAt: row.updated_at }] : []),
  ]),AI_HISTORY_STORAGE_BYTES,AI_HISTORY_CONTENT_LIMIT);
}

export async function finishSharedHistory(env, id, replies, now) {
  const row=await historyStatement(env, 'UPDATE ai_chat_history SET assistant_text=?,updated_at=? WHERE id=? RETURNING scope',
    replies.join('\n\n').slice(0, AI_HISTORY_CONTENT_LIMIT) || null, now, id).first();
  if(row)await pruneSharedHistory(env,row.scope);
}
