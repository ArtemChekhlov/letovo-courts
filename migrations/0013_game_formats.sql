ALTER TABLE bookings ADD COLUMN game_format TEXT NOT NULL DEFAULT 'casual' CHECK (game_format IN ('casual', 'competitive'));

ALTER TABLE bookings ADD COLUMN skill_level TEXT NOT NULL DEFAULT 'any' CHECK (skill_level IN ('any', 'beginner', 'intermediate', 'advanced'));

ALTER TABLE users ADD COLUMN sports_skills TEXT NOT NULL DEFAULT '{}' CHECK (length(sports_skills) <= 1024);
