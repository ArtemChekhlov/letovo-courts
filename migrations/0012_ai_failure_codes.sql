-- Store only technical failure codes, never message text, audio or credentials.
ALTER TABLE ai_updates ADD COLUMN failure_stage TEXT;

ALTER TABLE ai_updates ADD COLUMN failure_code TEXT;
