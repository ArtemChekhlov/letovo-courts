CREATE TRIGGER bookings_active_limit BEFORE INSERT ON bookings
WHEN NEW.ends_at > unixepoch() * 1000
BEGIN
  SELECT RAISE(ABORT, 'booking_active_limit') WHERE (
    SELECT count(*) FROM bookings
    WHERE host_id = NEW.host_id AND ends_at > unixepoch() * 1000
  ) >= 3;
END;
