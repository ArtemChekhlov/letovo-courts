CREATE TABLE ai_guest_requests (
  query_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

CREATE TABLE ai_guest_messages (
  inline_message_id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX ai_guest_messages_expiry ON ai_guest_messages(expires_at);
