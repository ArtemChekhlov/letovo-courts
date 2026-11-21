ALTER TABLE bookings ADD COLUMN audience TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'friends'));

ALTER TABLE bookings ADD COLUMN min_participants INTEGER NOT NULL DEFAULT 1
  CHECK (typeof(min_participants) = 'integer' AND min_participants >= 1 AND (max_participants IS NULL OR min_participants <= max_participants));

ALTER TABLE bookings ADD COLUMN finished_at INTEGER;

ALTER TABLE bookings ADD COLUMN original_end_minute INTEGER;

ALTER TABLE bookings ADD COLUMN extended_at INTEGER;

CREATE TABLE game_confirmations (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  confirmed_at INTEGER NOT NULL,
  PRIMARY KEY (booking_id, user_id)
);

CREATE TABLE game_notices (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('finish', 'extend', 'decline', 'roster')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'retry', 'sent', 'failed')),
  retry_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (booking_id, user_id, actor_id, kind)
);

CREATE INDEX game_notices_pending ON game_notices(status, retry_at);

DROP VIEW booking_availability;

DROP VIEW active_booking_waitlist;

CREATE VIEW active_booking_waitlist AS
  SELECT w.*, b.starts_at FROM booking_waitlist w JOIN bookings b ON b.id = w.booking_id
  WHERE b.visibility = 'open' AND b.starts_at > unixepoch() * 1000
    AND (w.expires_at IS NULL OR w.expires_at > unixepoch() * 1000)
    AND (b.audience = 'all' OR EXISTS (SELECT 1 FROM friendships f WHERE f.status = 'accepted'
      AND f.user_a = min(b.host_id, w.user_id) AND f.user_b = max(b.host_id, w.user_id)))
    AND NOT EXISTS (SELECT 1 FROM confirmed_participation p WHERE p.user_id = w.user_id AND p.date = b.date
      AND p.start_minute < b.end_minute AND p.end_minute > b.start_minute);

CREATE VIEW booking_availability AS
  SELECT c.*, max(0, c.max_participants - c.participant_count - (
    SELECT count(*) FROM active_booking_waitlist w WHERE w.booking_id = c.booking_id
  )) seats_left FROM booking_capacity c;

CREATE TRIGGER bookings_duration_limit BEFORE INSERT ON bookings
BEGIN
  SELECT RAISE(ABORT, 'booking_duration_limit') WHERE NEW.end_minute - NEW.start_minute >
    CASE WHEN NEW.venue_id = 'stadium' THEN 120 ELSE 90 END;
  SELECT RAISE(ABORT, 'booking_duration_chain') WHERE (
    WITH RECURSIVE chain(id, start_minute, end_minute) AS (
      SELECT NEW.id, NEW.start_minute, NEW.end_minute
      UNION
      SELECT b.id, b.start_minute, b.end_minute FROM bookings b JOIN chain c
        ON b.start_minute <= c.end_minute + 15 AND b.end_minute >= c.start_minute - 15
      WHERE b.host_id = NEW.host_id AND b.venue_id = NEW.venue_id AND b.date = NEW.date
    ) SELECT max(end_minute) - min(start_minute) FROM chain
  ) > CASE WHEN NEW.venue_id = 'stadium' THEN 120 ELSE 90 END;
END;

DROP TRIGGER bookings_interval_immutable;

CREATE TRIGGER bookings_identity_immutable
BEFORE UPDATE OF venue_id, date, start_minute, starts_at, host_id ON bookings
WHEN NEW.venue_id <> OLD.venue_id OR NEW.date <> OLD.date OR NEW.start_minute <> OLD.start_minute
  OR NEW.starts_at <> OLD.starts_at OR NEW.host_id <> OLD.host_id
BEGIN
  SELECT RAISE(ABORT, 'booking_interval_immutable');
END;

CREATE TRIGGER bookings_lifecycle_guard
BEFORE UPDATE OF end_minute, ends_at, finished_at, original_end_minute, extended_at ON bookings
WHEN NEW.end_minute <> OLD.end_minute OR NEW.ends_at <> OLD.ends_at
  OR NEW.finished_at IS NOT OLD.finished_at OR NEW.original_end_minute IS NOT OLD.original_end_minute
  OR NEW.extended_at IS NOT OLD.extended_at
BEGIN
  SELECT RAISE(ABORT, 'booking_lifecycle_invalid') WHERE NOT coalesce((
    (OLD.finished_at IS NULL AND NEW.finished_at IS NOT NULL
      AND NEW.extended_at IS OLD.extended_at AND NEW.original_end_minute = OLD.end_minute
      AND NEW.end_minute < OLD.end_minute AND NEW.end_minute > OLD.start_minute
      AND NEW.ends_at = (NEW.finished_at / 60000) * 60000
      AND NEW.finished_at >= OLD.starts_at + 60000 AND NEW.finished_at < OLD.ends_at
      AND typeof(NEW.finished_at) = 'integer' AND abs(NEW.finished_at - unixepoch() * 1000) < 3000)
    OR
    (OLD.finished_at IS NULL AND NEW.finished_at IS NULL AND OLD.extended_at IS NULL
      AND NEW.extended_at IS NOT NULL AND NEW.original_end_minute IS OLD.original_end_minute
      AND NEW.end_minute = OLD.end_minute + 30 AND NEW.end_minute <= 1260
      AND OLD.starts_at <= NEW.extended_at AND OLD.ends_at > NEW.extended_at
      AND OLD.ends_at - NEW.extended_at <= 900000
      AND typeof(NEW.extended_at) = 'integer' AND abs(NEW.extended_at - unixepoch() * 1000) < 3000)
  ), 0);
  SELECT RAISE(ABORT, 'booking_venue_overlap') WHERE NEW.ends_at > OLD.ends_at AND EXISTS (
    SELECT 1 FROM bookings b WHERE b.id <> NEW.id AND b.venue_id = NEW.venue_id AND b.date = NEW.date
      AND b.start_minute < NEW.end_minute AND b.end_minute > NEW.start_minute
  );
  SELECT RAISE(ABORT, 'booking_guest_overlap') WHERE NEW.ends_at > OLD.ends_at AND EXISTS (
    SELECT 1 FROM confirmed_participation ours JOIN confirmed_participation other
      ON other.user_id = ours.user_id AND other.date = NEW.date AND other.booking_id <> NEW.id
    WHERE ours.booking_id = NEW.id AND other.start_minute < NEW.end_minute AND other.end_minute > NEW.start_minute
  );
END;

CREATE TRIGGER join_requests_audience_insert BEFORE INSERT ON join_requests
WHEN NEW.status IN ('pending', 'accepted')
BEGIN
  SELECT RAISE(ABORT, 'booking_friends_only') WHERE EXISTS (
    SELECT 1 FROM bookings b WHERE b.id = NEW.booking_id AND b.audience = 'friends' AND b.host_id <> NEW.user_id
      AND NOT EXISTS (SELECT 1 FROM friendships f WHERE f.status = 'accepted'
        AND f.user_a = min(b.host_id, NEW.user_id) AND f.user_b = max(b.host_id, NEW.user_id))
  );
END;

CREATE TRIGGER join_requests_audience_update BEFORE UPDATE OF status, user_id, booking_id ON join_requests
WHEN NEW.status = 'accepted' AND (OLD.status <> 'accepted' OR OLD.user_id <> NEW.user_id OR OLD.booking_id <> NEW.booking_id)
BEGIN
  SELECT RAISE(ABORT, 'booking_friends_only') WHERE EXISTS (
    SELECT 1 FROM bookings b WHERE b.id = NEW.booking_id AND b.audience = 'friends' AND b.host_id <> NEW.user_id
      AND NOT EXISTS (SELECT 1 FROM friendships f WHERE f.status = 'accepted'
        AND f.user_a = min(b.host_id, NEW.user_id) AND f.user_b = max(b.host_id, NEW.user_id))
  );
END;

CREATE TRIGGER booking_waitlist_audience_insert BEFORE INSERT ON booking_waitlist
BEGIN
  SELECT RAISE(ABORT, 'booking_friends_only') WHERE EXISTS (
    SELECT 1 FROM bookings b WHERE b.id = NEW.booking_id AND b.audience = 'friends'
      AND NOT EXISTS (SELECT 1 FROM friendships f WHERE f.status = 'accepted'
        AND f.user_a = min(b.host_id, NEW.user_id) AND f.user_b = max(b.host_id, NEW.user_id))
  );
END;

CREATE TRIGGER join_requests_confirmation_delete AFTER DELETE ON join_requests
BEGIN
  DELETE FROM game_confirmations WHERE booking_id = OLD.booking_id AND user_id = OLD.user_id;
END;

CREATE TRIGGER join_requests_confirmation_decline AFTER UPDATE OF status ON join_requests
WHEN OLD.status = 'accepted' AND NEW.status <> 'accepted'
BEGIN
  DELETE FROM game_confirmations WHERE booking_id = OLD.booking_id AND user_id = OLD.user_id;
END;

CREATE TRIGGER join_requests_decline_notice_insert AFTER INSERT ON join_requests
WHEN NEW.status = 'accepted'
BEGIN
  DELETE FROM game_notices WHERE booking_id = NEW.booking_id AND actor_id = NEW.user_id AND kind = 'decline';
END;

CREATE TRIGGER join_requests_decline_notice_update AFTER UPDATE OF status ON join_requests
WHEN NEW.status = 'accepted' AND OLD.status <> 'accepted'
BEGIN
  DELETE FROM game_notices WHERE booking_id = NEW.booking_id AND actor_id = NEW.user_id AND kind = 'decline';
END;
