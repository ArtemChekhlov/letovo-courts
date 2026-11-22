CREATE TABLE bot_interactions (
  id TEXT PRIMARY KEY,
  telegram_update_id INTEGER UNIQUE,
  kind TEXT NOT NULL,
  scope TEXT,
  actor_id TEXT,
  actor_name TEXT,
  input_type TEXT NOT NULL,
  input_text TEXT,
  started_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  finished_at INTEGER,
  elapsed_ms INTEGER,
  delivery_count INTEGER NOT NULL DEFAULT 1,
  outcome TEXT NOT NULL DEFAULT 'processing',
  failure_stage TEXT,
  http_status INTEGER
);
CREATE INDEX bot_interactions_time ON bot_interactions(started_at);
CREATE INDEX bot_interactions_scope ON bot_interactions(scope,started_at);
CREATE INDEX bot_interactions_outcome ON bot_interactions(outcome,started_at);

CREATE TABLE bot_interaction_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  interaction_id TEXT NOT NULL REFERENCES bot_interactions(id) ON DELETE CASCADE,
  phase TEXT NOT NULL,
  details TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX bot_interaction_events_trace ON bot_interaction_events(interaction_id,id);
