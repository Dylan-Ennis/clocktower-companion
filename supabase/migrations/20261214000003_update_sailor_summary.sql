-- Match the Sailor's summary to the character data.
update characters
set ability_text = 'Each night shares a drink with a living player: either the Sailor or that player, the Storyteller''s pick, is drunk until dusk. A healthy Sailor cannot die.'
where id = 'sailor' and edition = 'bmr';
