-- The Storyteller can bring a player back to life by hand. No character did that, so the source is empty,
-- as it already is for the Storyteller's own poison in status_effects.
alter table revivals alter column source_character_id drop not null;

-- When it was saved: a revival by hand undoes the deaths saved before it, never one saved after it.
-- Older rows stay empty, because nobody recorded their time.
alter table revivals add column if not exists created_at timestamptz;
alter table revivals alter column created_at set default clock_timestamp();
