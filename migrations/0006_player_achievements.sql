CREATE TABLE player_achievements (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL,
  earned_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, achievement_id)
);

ALTER TABLE users ADD COLUMN show_sports_progress INTEGER NOT NULL DEFAULT 1
  CHECK (show_sports_progress IN (0, 1));
