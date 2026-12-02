-- The Ravenkeeper's preset answer, set by the ST before they pick (design §9):
-- { "default": "correct" | <characterId>, "bySeat": { <seatId>: <characterId> } }
alter table night_prompts add column preset jsonb;
