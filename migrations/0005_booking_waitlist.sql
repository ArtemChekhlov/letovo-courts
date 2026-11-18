CREATE TABLE booking_waitlist (
  queue_order INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  booking_id TEXT NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at INTEGER,
  notice_after INTEGER DEFAULT 0,
  UNIQUE (booking_id, user_id)
);

CREATE INDEX booking_waitlist_user ON booking_waitlist (user_id, booking_id);
CREATE INDEX booking_waitlist_booking_order ON booking_waitlist (booking_id, queue_order);

CREATE VIEW active_booking_waitlist AS
  SELECT w.*, b.starts_at
  FROM booking_waitlist w JOIN bookings b ON b.id = w.booking_id
  WHERE b.visibility = 'open' AND b.starts_at > unixepoch() * 1000
    AND (w.expires_at IS NULL OR w.expires_at > unixepoch() * 1000)
    AND NOT EXISTS (
      SELECT 1 FROM confirmed_participation p WHERE p.user_id = w.user_id AND p.date = b.date
        AND p.start_minute < b.end_minute AND p.end_minute > b.start_minute
    );

CREATE VIEW booking_availability AS
  SELECT c.*, max(0, c.max_participants - c.participant_count - (
    SELECT count(*) FROM active_booking_waitlist w WHERE w.booking_id = c.booking_id
  )) seats_left FROM booking_capacity c;

CREATE TRIGGER join_requests_waitlist_insert BEFORE INSERT ON join_requests
WHEN NEW.status IN ('pending', 'accepted') AND NOT EXISTS (
  SELECT 1 FROM join_requests j WHERE j.booking_id = NEW.booking_id AND j.user_id = NEW.user_id
)
BEGIN
  SELECT RAISE(ABORT, 'booking_waitlisted') WHERE NEW.status = 'pending' AND EXISTS (
    SELECT 1 FROM active_booking_waitlist w WHERE w.booking_id = NEW.booking_id AND w.user_id = NEW.user_id
  );
  SELECT RAISE(ABORT, 'booking_capacity_full') WHERE EXISTS (
    SELECT 1 FROM booking_availability c WHERE c.booking_id = NEW.booking_id AND c.seats_left = 0
  ) AND NOT EXISTS (
    SELECT 1 FROM active_booking_waitlist w WHERE NEW.status = 'accepted'
      AND w.booking_id = NEW.booking_id AND w.user_id = NEW.user_id AND w.id = NEW.id
      AND w.expires_at IS NOT NULL
  );
END;

CREATE TRIGGER join_requests_waitlist_update BEFORE UPDATE OF status, booking_id ON join_requests
WHEN NEW.status = 'accepted' AND (OLD.status <> 'accepted' OR OLD.booking_id <> NEW.booking_id)
BEGIN
  SELECT RAISE(ABORT, 'booking_capacity_full') WHERE EXISTS (
    SELECT 1 FROM booking_availability c WHERE c.booking_id = NEW.booking_id AND c.seats_left = 0
  );
END;

CREATE TRIGGER join_requests_waitlist_claim AFTER INSERT ON join_requests
WHEN NEW.status = 'accepted'
BEGIN
  DELETE FROM booking_waitlist WHERE booking_id = NEW.booking_id AND user_id = NEW.user_id;
END;
