CREATE TABLE ai_dialogue_tasks (
  actor_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  task TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (actor_id, scope)
);

CREATE TABLE bot_game_invitations (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  host_id TEXT NOT NULL REFERENCES users(id),
  friends_only INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','claimed','retry','sent','skipped','failed','uncertain')),
  retry_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (booking_id, revision, user_id)
);
CREATE INDEX bot_game_invitations_pending ON bot_game_invitations(status,retry_at,created_at);
