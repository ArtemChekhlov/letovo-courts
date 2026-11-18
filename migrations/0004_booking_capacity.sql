ALTER TABLE bookings ADD COLUMN max_participants INTEGER
  CHECK (max_participants IS NULL OR (typeof(max_participants) = 'integer' AND max_participants BETWEEN 1 AND 100));

CREATE INDEX join_requests_booking_status ON join_requests (booking_id, status);

CREATE VIEW booking_capacity AS
  SELECT b.id booking_id, b.max_participants, 1 + (
    SELECT count(*) FROM join_requests j WHERE j.booking_id = b.id AND j.status = 'accepted'
  ) participant_count FROM bookings b;

CREATE TRIGGER join_requests_capacity_insert BEFORE INSERT ON join_requests
WHEN NEW.status = 'accepted' OR (NEW.status = 'pending' AND NOT EXISTS (
  SELECT 1 FROM join_requests j WHERE j.booking_id = NEW.booking_id AND j.user_id = NEW.user_id
))
BEGIN
  SELECT RAISE(ABORT, 'booking_capacity_full') WHERE EXISTS (
    SELECT 1 FROM booking_capacity c WHERE c.booking_id = NEW.booking_id AND c.participant_count >= c.max_participants
  );
END;

CREATE TRIGGER join_requests_capacity_update BEFORE UPDATE OF status, booking_id ON join_requests
WHEN NEW.status = 'accepted' AND (OLD.status <> 'accepted' OR OLD.booking_id <> NEW.booking_id)
BEGIN
  SELECT RAISE(ABORT, 'booking_capacity_full') WHERE EXISTS (
    SELECT 1 FROM booking_capacity c WHERE c.booking_id = NEW.booking_id AND c.participant_count >= c.max_participants
  );
END;

CREATE TRIGGER bookings_capacity_update BEFORE UPDATE OF max_participants ON bookings
WHEN NEW.max_participants IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'booking_capacity_full') WHERE EXISTS (
    SELECT 1 FROM booking_capacity c WHERE c.booking_id = OLD.id AND c.participant_count > NEW.max_participants
  );
END;
