-- Keep the legacy 2000-character column for rollback compatibility; new code
-- reads the complete message when present. Existing rows and IDs stay intact.
ALTER TABLE ai_chat_history ADD COLUMN user_text_full TEXT
  CHECK (user_text_full IS NULL OR length(user_text_full) <= 4000);
