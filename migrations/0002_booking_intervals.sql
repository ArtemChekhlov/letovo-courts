ALTER TABLE bookings RENAME TO bookings_legacy;

ALTER TABLE join_requests RENAME TO join_requests_legacy;

ALTER TABLE attendance RENAME TO attendance_legacy;

ALTER TABLE reminder_deliveries RENAME TO reminder_deliveries_legacy;

CREATE TABLE bookings (
  id TEXT PRIMARY KEY NOT NULL,
  venue_id TEXT NOT NULL,
  date TEXT NOT NULL,
  start_minute INTEGER NOT NULL CHECK (typeof(start_minute) = 'integer' AND start_minute BETWEEN 540 AND 1259),
  end_minute INTEGER NOT NULL CHECK (typeof(end_minute) = 'integer' AND end_minute BETWEEN start_minute + 1 AND 1260),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL CHECK (ends_at = starts_at + (end_minute - start_minute) * 60000),
  visibility TEXT NOT NULL CHECK (visibility IN ('open', 'closed')),
  host_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE join_requests (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')),
  UNIQUE (booking_id, user_id)
);

CREATE TABLE attendance (
  booking_id TEXT NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (booking_id, user_id)
);

CREATE TABLE reminder_deliveries (
  booking_id TEXT NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('claimed', 'retry', 'sent', 'failed')),
  retry_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (booking_id, user_id)
);

INSERT INTO bookings (id, venue_id, date, start_minute, end_minute, starts_at, ends_at, visibility, host_id)
SELECT id, venue_id, date, hour * 60, (hour + 1) * 60, starts_at, starts_at + 3600000, visibility, host_id
FROM bookings_legacy;

INSERT INTO join_requests (id, booking_id, user_id, status)
SELECT id, booking_id, user_id, status FROM join_requests_legacy;

INSERT INTO attendance (booking_id, user_id)
SELECT booking_id, user_id FROM attendance_legacy;

INSERT INTO reminder_deliveries (booking_id, user_id, status, retry_at)
SELECT booking_id, user_id, status, retry_at FROM reminder_deliveries_legacy;

DROP TABLE join_requests_legacy;

DROP TABLE attendance_legacy;

DROP TABLE reminder_deliveries_legacy;

DROP TABLE bookings_legacy;

CREATE INDEX bookings_host ON bookings (host_id, date, start_minute);

CREATE INDEX bookings_venue ON bookings (venue_id, date, start_minute);

CREATE INDEX bookings_date ON bookings (date, start_minute);

CREATE INDEX bookings_start ON bookings (starts_at);

CREATE INDEX join_requests_user ON join_requests (user_id, status, booking_id);

CREATE INDEX attendance_user ON attendance (user_id, booking_id);

CREATE VIEW confirmed_participation AS
  SELECT host_id user_id, id booking_id, date, start_minute, end_minute FROM bookings
  UNION ALL
  SELECT j.user_id, b.id, b.date, b.start_minute, b.end_minute
  FROM join_requests j JOIN bookings b ON b.id = j.booking_id WHERE j.status = 'accepted';

CREATE TRIGGER bookings_no_overlap BEFORE INSERT ON bookings
BEGIN
  SELECT RAISE(ABORT, 'booking_venue_overlap') WHERE EXISTS (
    SELECT 1 FROM bookings b WHERE b.venue_id = NEW.venue_id AND b.date = NEW.date
      AND b.start_minute < NEW.end_minute AND b.end_minute > NEW.start_minute
  );
  SELECT RAISE(ABORT, 'booking_player_overlap') WHERE EXISTS (
    SELECT 1 FROM confirmed_participation p WHERE p.user_id = NEW.host_id AND p.date = NEW.date
      AND p.start_minute < NEW.end_minute AND p.end_minute > NEW.start_minute
  );
END;

CREATE TRIGGER bookings_interval_immutable
BEFORE UPDATE OF venue_id, date, start_minute, end_minute, starts_at, ends_at, host_id ON bookings
BEGIN
  SELECT RAISE(ABORT, 'booking_interval_immutable');
END;

CREATE TRIGGER join_requests_no_overlap_insert BEFORE INSERT ON join_requests
WHEN NEW.status = 'accepted'
BEGIN
  SELECT RAISE(ABORT, 'booking_guest_overlap') WHERE EXISTS (
    SELECT 1 FROM bookings b JOIN confirmed_participation p ON p.date = b.date
    WHERE b.id = NEW.booking_id AND p.user_id = NEW.user_id AND p.booking_id <> b.id
      AND p.start_minute < b.end_minute AND p.end_minute > b.start_minute
  );
END;

CREATE TRIGGER join_requests_no_overlap_update BEFORE UPDATE OF status, booking_id, user_id ON join_requests
WHEN NEW.status = 'accepted'
  AND (OLD.status <> 'accepted' OR OLD.booking_id <> NEW.booking_id OR OLD.user_id <> NEW.user_id)
BEGIN
  SELECT RAISE(ABORT, 'booking_guest_overlap') WHERE EXISTS (
    SELECT 1 FROM bookings b JOIN confirmed_participation p ON p.date = b.date
    WHERE b.id = NEW.booking_id AND p.user_id = NEW.user_id AND p.booking_id <> b.id
      AND p.start_minute < b.end_minute AND p.end_minute > b.start_minute
  );
END;
