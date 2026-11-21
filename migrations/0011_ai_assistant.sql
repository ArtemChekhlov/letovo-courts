CREATE TABLE ai_updates (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL);

CREATE TABLE ai_proposals (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (length(payload) <= 4096),
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'done'))
);

CREATE TABLE ai_history (
  actor_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  messages TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (actor_id, chat_id)
);

CREATE TABLE ai_requests (id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, created_at INTEGER NOT NULL);

CREATE INDEX ai_requests_actor ON ai_requests(actor_id, created_at);

CREATE TABLE ai_groups (
  chat_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  minute INTEGER NOT NULL CHECK (minute BETWEEN 0 AND 1439),
  last_date TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);
