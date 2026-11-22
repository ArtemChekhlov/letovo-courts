CREATE TABLE ai_chat_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  source_key TEXT UNIQUE,
  actor_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  user_text TEXT NOT NULL CHECK (length(user_text) <= 2000),
  assistant_text TEXT,
  requested_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX ai_chat_history_scope ON ai_chat_history(scope, updated_at);

-- Import only messages addressed to the bot in shared conversations. Personal
-- bot dialogs are deliberately excluded. Internal model plans are not shared.
WITH legacy AS (
  SELECT *, substr(chat_id, 15) AS private_suffix FROM ai_history
  WHERE chat_id LIKE 'guest:%' OR chat_id GLOB '-[0-9]*'
), scoped AS (
  SELECT *, CASE
    WHEN chat_id LIKE 'guest:private:%' THEN 'guest:private:' ||
      min(actor_id, substr(private_suffix, 1, instr(private_suffix, ':') - 1)) || ':' ||
      max(actor_id, substr(private_suffix, 1, instr(private_suffix, ':') - 1)) || ':' ||
      substr(private_suffix, instr(private_suffix, ':') + 1)
    WHEN chat_id LIKE 'guest:group:%' THEN 'chat:group:' || substr(chat_id, 13)
    WHEN chat_id LIKE 'guest:supergroup:%' THEN 'chat:group:' || substr(chat_id, 18)
    WHEN chat_id GLOB '-[0-9]*' THEN 'chat:group:' || chat_id || ':0'
    END AS shared_scope FROM legacy
)
INSERT INTO ai_chat_history(scope,source_key,actor_id,author_name,user_text,requested_at,updated_at)
SELECT h.shared_scope, 'legacy:' || json_array(h.chat_id,h.actor_id,h.updated_at,entry.key),
  h.actor_id, CASE WHEN length(coalesce(u.username,'')) > 0 THEN '@' || u.username ELSE 'Участник' END,
  substr(json_extract(entry.value,'$.content'),1,2000),
  json_extract(entry.value,'$.createdAt'), h.updated_at
FROM scoped h, json_each(h.messages) entry LEFT JOIN users u ON u.id=h.actor_id
WHERE h.shared_scope IS NOT NULL AND json_extract(entry.value,'$.role')='user'
  AND typeof(json_extract(entry.value,'$.content'))='text';

DELETE FROM ai_chat_history WHERE id IN (
  SELECT id FROM (SELECT id,row_number() OVER (
    PARTITION BY scope ORDER BY coalesce(requested_at,updated_at) DESC,id DESC) AS position
    FROM ai_chat_history) WHERE position > 20
);
