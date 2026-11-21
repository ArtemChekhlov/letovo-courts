-- Keep cards after a booking is deleted so its Telegram message can be closed.
CREATE TABLE telegram_game_cards (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL,
  viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  thread_id INTEGER NOT NULL DEFAULT 0,
  message_id INTEGER,
  content_hash TEXT,
  summary TEXT NOT NULL DEFAULT '',
  dirty_version INTEGER NOT NULL DEFAULT 1,
  sent_version INTEGER NOT NULL DEFAULT 0,
  next_refresh_at INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  UNIQUE (booking_id, chat_id, thread_id)
);

CREATE INDEX telegram_game_cards_due ON telegram_game_cards(disabled, retry_at, lease_until);

CREATE TRIGGER live_cards_booking_update AFTER UPDATE ON bookings BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id = NEW.id;
END;

CREATE TRIGGER live_cards_booking_delete AFTER DELETE ON bookings BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id = OLD.id;
END;

CREATE TRIGGER live_cards_join_insert AFTER INSERT ON join_requests BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id = NEW.booking_id;
END;

CREATE TRIGGER live_cards_join_update AFTER UPDATE ON join_requests BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id IN (OLD.booking_id, NEW.booking_id);
END;

CREATE TRIGGER live_cards_join_delete AFTER DELETE ON join_requests BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id = OLD.booking_id;
END;

CREATE TRIGGER live_cards_confirm_insert AFTER INSERT ON game_confirmations BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id = NEW.booking_id;
END;

CREATE TRIGGER live_cards_confirm_delete AFTER DELETE ON game_confirmations BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id = OLD.booking_id;
END;

CREATE TRIGGER live_cards_waitlist_insert AFTER INSERT ON booking_waitlist BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id = NEW.booking_id;
END;

CREATE TRIGGER live_cards_waitlist_update AFTER UPDATE OF booking_id, user_id, expires_at ON booking_waitlist BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id IN (OLD.booking_id, NEW.booking_id);
END;

CREATE TRIGGER live_cards_waitlist_delete AFTER DELETE ON booking_waitlist BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id = OLD.booking_id;
END;

CREATE TRIGGER live_cards_user_update AFTER UPDATE OF first_name, last_name, username ON users
WHEN OLD.first_name IS NOT NEW.first_name OR OLD.last_name IS NOT NEW.last_name OR OLD.username IS NOT NEW.username BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE booking_id IN (
    SELECT id FROM bookings WHERE host_id = NEW.id
    UNION SELECT booking_id FROM join_requests WHERE user_id = NEW.id AND status = 'accepted'
  );
END;

CREATE TRIGGER live_cards_friend_update AFTER UPDATE ON friendships BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE viewer_id IN (OLD.user_a, OLD.user_b, NEW.user_a, NEW.user_b);
END;

CREATE TRIGGER live_cards_friend_insert AFTER INSERT ON friendships BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE viewer_id IN (NEW.user_a, NEW.user_b);
END;

CREATE TRIGGER live_cards_friend_delete AFTER DELETE ON friendships BEGIN
  UPDATE telegram_game_cards SET dirty_version = dirty_version + 1 WHERE viewer_id IN (OLD.user_a, OLD.user_b);
END;
