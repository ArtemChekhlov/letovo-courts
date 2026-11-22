-- A booking may last up to three hours on every venue. Existing bookings are retained.
DROP TRIGGER bookings_duration_limit;
CREATE TRIGGER bookings_duration_limit BEFORE INSERT ON bookings
BEGIN
  SELECT RAISE(ABORT, 'booking_duration_limit') WHERE NEW.end_minute - NEW.start_minute >
    180;
  SELECT RAISE(ABORT, 'booking_duration_chain') WHERE (
    WITH RECURSIVE chain(id, start_minute, end_minute) AS (
      SELECT NEW.id, NEW.start_minute, NEW.end_minute
      UNION
      SELECT b.id, b.start_minute, b.end_minute FROM bookings b JOIN chain c
        ON b.start_minute <= c.end_minute + 15 AND b.end_minute >= c.start_minute - 15
      WHERE b.host_id = NEW.host_id AND b.venue_id = NEW.venue_id AND b.date = NEW.date
    ) SELECT max(end_minute) - min(start_minute) FROM chain
  ) > 180;
END;

DROP TRIGGER bookings_reschedule_guard;
CREATE TRIGGER bookings_reschedule_guard BEFORE UPDATE OF revision, rescheduled_at, date, start_minute, end_minute, starts_at, ends_at ON bookings
WHEN NEW.revision <> OLD.revision OR NEW.rescheduled_at IS NOT OLD.rescheduled_at
BEGIN
  SELECT RAISE(ABORT, 'booking_reschedule_invalid') WHERE NOT coalesce((OLD.starts_at > unixepoch() * 1000 AND NEW.revision = OLD.revision + 1
      AND NEW.finished_at IS NULL AND OLD.finished_at IS NULL
      AND NEW.extended_at IS OLD.extended_at AND NEW.original_end_minute IS OLD.original_end_minute
      AND typeof(NEW.rescheduled_at) = 'integer' AND abs(NEW.rescheduled_at - unixepoch() * 1000) < 3000), 0)
    OR NEW.starts_at <= unixepoch() * 1000;
  SELECT RAISE(ABORT, 'booking_duration_limit') WHERE NEW.end_minute - NEW.start_minute > 180;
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
  ) > 180;
END;

CREATE TRIGGER bookings_three_hour_update_cap BEFORE UPDATE OF start_minute, end_minute ON bookings
WHEN NEW.end_minute - NEW.start_minute > 180
BEGIN
  SELECT RAISE(ABORT, 'booking_duration_limit');
END;
