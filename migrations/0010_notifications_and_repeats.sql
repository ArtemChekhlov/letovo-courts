ALTER TABLE users ADD COLUMN notification_mode TEXT NOT NULL DEFAULT 'all' CHECK (notification_mode IN ('all', 'important', 'none'));

UPDATE users SET notification_mode = 'none' WHERE reminders = 0;

ALTER TABLE bookings ADD COLUMN source_booking_id TEXT;

CREATE TABLE repeat_notices (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  source_booking_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'retry', 'sent', 'failed')),
  retry_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (booking_id, user_id)
);

CREATE TRIGGER bookings_repeat_source BEFORE INSERT ON bookings
WHEN NEW.source_booking_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'repeat_source_invalid') WHERE NOT EXISTS (
    SELECT 1 FROM bookings b WHERE b.id = NEW.source_booking_id AND b.host_id = NEW.host_id);
END;

CREATE TRIGGER bookings_repeat_notice AFTER INSERT ON bookings
WHEN NEW.source_booking_id IS NOT NULL
BEGIN
  INSERT INTO repeat_notices (booking_id, source_booking_id, user_id, created_at)
  SELECT NEW.id, NEW.source_booking_id, j.user_id, unixepoch() * 1000
  FROM join_requests j WHERE j.booking_id = NEW.source_booking_id AND j.status = 'accepted'
    AND j.user_id <> NEW.host_id ON CONFLICT DO NOTHING;
END;

CREATE INDEX repeat_notices_pending ON repeat_notices(status, retry_at, created_at);
