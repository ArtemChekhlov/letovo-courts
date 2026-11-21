ALTER TABLE bookings ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK (typeof(revision) = 'integer' AND revision BETWEEN 0 AND 99999);

ALTER TABLE bookings ADD COLUMN rescheduled_at INTEGER;

ALTER TABLE game_notices ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;

ALTER TABLE reminder_deliveries ADD COLUMN booking_revision INTEGER NOT NULL DEFAULT 0;

ALTER TABLE users ADD COLUMN booking_preferences TEXT NOT NULL DEFAULT '{"duration":60,"maxParticipants":4,"minParticipants":2,"audience":"all","visibility":"open"}' CHECK (length(booking_preferences) <= 512);

CREATE TABLE booking_events (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('cancel', 'reschedule', 'available')),
  venue_id TEXT NOT NULL,
  date TEXT NOT NULL,
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  previous_date TEXT,
  previous_start_minute INTEGER,
  previous_end_minute INTEGER,
  revision INTEGER NOT NULL DEFAULT 0,
  watch_id TEXT,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'retry', 'sent', 'failed')),
  retry_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX booking_events_pending ON booking_events(status, retry_at, created_at);

CREATE TABLE venue_watches (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  venue_id TEXT NOT NULL,
  date TEXT NOT NULL,
  start_minute INTEGER NOT NULL CHECK (typeof(start_minute) = 'integer' AND start_minute BETWEEN 540 AND 1259),
  end_minute INTEGER NOT NULL CHECK (typeof(end_minute) = 'integer' AND end_minute BETWEEN start_minute + 1 AND 1260),
  min_duration INTEGER NOT NULL CHECK (typeof(min_duration) = 'integer' AND min_duration BETWEEN 1 AND end_minute - start_minute),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'notified')),
  next_check_at INTEGER NOT NULL DEFAULT 0,
  notified_at INTEGER,
  offer_start_minute INTEGER,
  offer_end_minute INTEGER
);

CREATE UNIQUE INDEX venue_watches_active_unique ON venue_watches(user_id, venue_id, date, start_minute, end_minute, min_duration) WHERE status = 'active';

CREATE INDEX venue_watches_due ON venue_watches(status, next_check_at);

CREATE TRIGGER venue_watches_limit BEFORE INSERT ON venue_watches
WHEN NEW.status = 'active'
BEGIN
  SELECT RAISE(ABORT, 'venue_watch_limit') WHERE (SELECT count(*) FROM venue_watches w
    WHERE w.user_id = NEW.user_id AND w.status = 'active'
      AND unixepoch(w.date || 'T00:00:00+03:00') * 1000 + w.end_minute * 60000 > unixepoch() * 1000) >= 5;
END;

-- Snapshots survive deletion of the booking and its membership rows.
CREATE TRIGGER bookings_cancel_notice BEFORE DELETE ON bookings
WHEN OLD.starts_at > unixepoch() * 1000
BEGIN
  INSERT INTO booking_events (id, booking_id, user_id, kind, venue_id, date, start_minute, end_minute, revision, created_at)
  SELECT OLD.id || ':cancel:' || recipient.user_id, OLD.id, recipient.user_id, 'cancel', OLD.venue_id, OLD.date,
    OLD.start_minute, OLD.end_minute, OLD.revision, unixepoch() * 1000
  FROM (SELECT user_id FROM join_requests WHERE booking_id = OLD.id AND status IN ('pending', 'accepted')
    UNION SELECT user_id FROM booking_waitlist WHERE booking_id = OLD.id) recipient
  WHERE recipient.user_id <> OLD.host_id ON CONFLICT DO NOTHING;
END;

DROP TRIGGER bookings_identity_immutable;

CREATE TRIGGER bookings_identity_immutable BEFORE UPDATE OF venue_id, date, start_minute, starts_at, host_id ON bookings
WHEN NEW.venue_id <> OLD.venue_id OR NEW.host_id <> OLD.host_id OR (
  (NEW.date <> OLD.date OR NEW.start_minute <> OLD.start_minute OR NEW.starts_at <> OLD.starts_at)
  AND NOT coalesce((OLD.starts_at > unixepoch() * 1000 AND NEW.revision = OLD.revision + 1
      AND NEW.finished_at IS NULL AND OLD.finished_at IS NULL
      AND NEW.extended_at IS OLD.extended_at AND NEW.original_end_minute IS OLD.original_end_minute
      AND typeof(NEW.rescheduled_at) = 'integer' AND abs(NEW.rescheduled_at - unixepoch() * 1000) < 3000), 0))
BEGIN
  SELECT RAISE(ABORT, 'booking_interval_immutable');
END;

DROP TRIGGER bookings_lifecycle_guard;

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
    OR (OLD.starts_at > unixepoch() * 1000 AND NEW.revision = OLD.revision + 1
      AND NEW.finished_at IS NULL AND OLD.finished_at IS NULL
      AND NEW.extended_at IS OLD.extended_at AND NEW.original_end_minute IS OLD.original_end_minute
      AND typeof(NEW.rescheduled_at) = 'integer' AND abs(NEW.rescheduled_at - unixepoch() * 1000) < 3000)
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

CREATE TRIGGER bookings_reschedule_guard BEFORE UPDATE OF revision, rescheduled_at, date, start_minute, end_minute, starts_at, ends_at ON bookings
WHEN NEW.revision <> OLD.revision OR NEW.rescheduled_at IS NOT OLD.rescheduled_at
BEGIN
  SELECT RAISE(ABORT, 'booking_reschedule_invalid') WHERE NOT coalesce((OLD.starts_at > unixepoch() * 1000 AND NEW.revision = OLD.revision + 1
      AND NEW.finished_at IS NULL AND OLD.finished_at IS NULL
      AND NEW.extended_at IS OLD.extended_at AND NEW.original_end_minute IS OLD.original_end_minute
      AND typeof(NEW.rescheduled_at) = 'integer' AND abs(NEW.rescheduled_at - unixepoch() * 1000) < 3000), 0)
    OR NEW.starts_at <= unixepoch() * 1000;
  SELECT RAISE(ABORT, 'booking_duration_limit') WHERE NEW.end_minute - NEW.start_minute > CASE WHEN NEW.venue_id = 'stadium' THEN 120 ELSE 90 END;
  SELECT RAISE(ABORT, 'booking_venue_overlap') WHERE EXISTS (SELECT 1 FROM bookings b WHERE b.id <> NEW.id
    AND b.venue_id = NEW.venue_id AND b.date = NEW.date AND b.start_minute < NEW.end_minute AND b.end_minute > NEW.start_minute);
  SELECT RAISE(ABORT, 'booking_guest_overlap') WHERE EXISTS (
    SELECT 1 FROM confirmed_participation p WHERE p.booking_id <> NEW.id AND p.date = NEW.date
      AND p.start_minute < NEW.end_minute AND p.end_minute > NEW.start_minute
      AND (p.user_id = NEW.host_id OR EXISTS (SELECT 1 FROM join_requests j
        WHERE j.booking_id = NEW.id AND j.user_id = p.user_id AND j.status = 'accepted')));
  SELECT RAISE(ABORT, 'booking_duration_chain') WHERE (
    WITH RECURSIVE chain(id, start_minute, end_minute) AS (
      SELECT NEW.id, NEW.start_minute, NEW.end_minute
      UNION SELECT b.id, b.start_minute, b.end_minute FROM bookings b JOIN chain c
        ON b.start_minute <= c.end_minute + 15 AND b.end_minute >= c.start_minute - 15
      WHERE b.id <> OLD.id AND b.host_id = NEW.host_id AND b.venue_id = NEW.venue_id AND b.date = NEW.date
    ) SELECT max(end_minute) - min(start_minute) FROM chain
  ) > CASE WHEN NEW.venue_id = 'stadium' THEN 120 ELSE 90 END;
END;

CREATE TRIGGER bookings_reschedule_notice AFTER UPDATE OF revision ON bookings
WHEN NEW.revision <> OLD.revision
BEGIN
  INSERT INTO booking_events (id, booking_id, user_id, kind, venue_id, date, start_minute, end_minute,
    previous_date, previous_start_minute, previous_end_minute, revision, created_at)
  SELECT NEW.id || ':move:' || NEW.revision || ':' || recipient.user_id, NEW.id, recipient.user_id, 'reschedule', NEW.venue_id,
    NEW.date, NEW.start_minute, NEW.end_minute, OLD.date, OLD.start_minute, OLD.end_minute, NEW.revision, NEW.rescheduled_at
  FROM (SELECT user_id, status FROM join_requests WHERE booking_id = NEW.id AND status IN ('pending', 'accepted')
    UNION SELECT user_id, 'waiting' FROM booking_waitlist WHERE booking_id = NEW.id) recipient
  WHERE recipient.user_id <> NEW.host_id AND (recipient.status = 'accepted' OR NEW.audience = 'all'
    OR EXISTS (SELECT 1 FROM friendships f WHERE f.status = 'accepted'
      AND f.user_a = min(NEW.host_id, recipient.user_id) AND f.user_b = max(NEW.host_id, recipient.user_id)))
  ON CONFLICT DO NOTHING;
  DELETE FROM game_confirmations WHERE booking_id = NEW.id;
  DELETE FROM reminder_deliveries WHERE booking_id = NEW.id;
  DELETE FROM game_notices WHERE booking_id = NEW.id;
  UPDATE booking_waitlist SET id = lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-'
    || lower(hex(randomblob(2))) || '-' || lower(hex(randomblob(2))) || '-' || lower(hex(randomblob(6))),
    expires_at = NULL, notice_after = 0 WHERE booking_id = NEW.id;
END;
