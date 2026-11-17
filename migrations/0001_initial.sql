CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  username TEXT,
  photo TEXT,
  telegram_auth_at INTEGER NOT NULL,
  team TEXT NOT NULL DEFAULT '',
  reminders INTEGER NOT NULL DEFAULT 0 CHECK (reminders IN (0, 1))
);

CREATE UNIQUE INDEX users_username ON users (lower(username)) WHERE username IS NOT NULL;

CREATE TABLE bookings (
  id TEXT PRIMARY KEY NOT NULL,
  venue_id TEXT NOT NULL,
  date TEXT NOT NULL,
  hour INTEGER NOT NULL CHECK (hour BETWEEN 9 AND 20),
  starts_at INTEGER NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('open', 'closed')),
  host_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  UNIQUE (date, venue_id, hour)
);

CREATE INDEX bookings_host ON bookings (host_id, starts_at);
CREATE INDEX bookings_start ON bookings (starts_at);

CREATE TABLE join_requests (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')),
  UNIQUE (booking_id, user_id)
);

CREATE INDEX join_requests_user ON join_requests (user_id, status, booking_id);

CREATE TABLE friendships (
  user_a TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  user_b TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b),
  CHECK (requested_by IN (user_a, user_b))
);

CREATE INDEX friendships_user_b ON friendships (user_b, user_a);

CREATE TABLE attendance (
  booking_id TEXT NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (booking_id, user_id)
);

CREATE INDEX attendance_user ON attendance (user_id, booking_id);

CREATE TABLE reminder_deliveries (
  booking_id TEXT NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('claimed', 'retry', 'sent', 'failed')),
  retry_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (booking_id, user_id)
);
