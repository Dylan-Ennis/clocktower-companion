-- Any script, part 2: more back-fills for games saved before the any-script engine. Data only: no
-- new columns, tables or enum values. The source updates only fill empty (null) sources and the
-- Outsider shift update only empties a value, so running it again changes nothing, and the code
-- that is live (which never reads or writes these columns) is unaffected.
-- Old games are all Trouble Brewing, where each mapping below names exactly one character; the
-- updates are limited to Trouble Brewing games all the same.

-- ---------------------------------------------------------------- role changes
-- A starpass makes a Minion the new Imp; the Scarlet Woman's takeover is her own ability.
update role_changes rc set source_character_id = case rc.cause::text
  when 'starpass' then 'imp'
  when 'scarlet_woman' then 'scarletwoman'
end
from games g
where g.id = rc.game_id and g.script_id = 'trouble-brewing'
  and rc.source_character_id is null and rc.cause::text in ('starpass', 'scarlet_woman');

-- ---------------------------------------------------------------- status effects
-- Only rows that name the player who caused them (a Storyteller's poisoning names nobody).
update status_effects se set source_character_id = case se.effect::text
  when 'poisoned' then 'poisoner'
  when 'protected' then 'monk'
  when 'master' then 'butler'
end
from games g
where g.id = se.game_id and g.script_id = 'trouble-brewing'
  and se.source_character_id is null and se.source_player_id is not null
  and se.effect::text in ('poisoned', 'protected', 'master');

-- ---------------------------------------------------------------- outsider shift
-- 3 and 4 player games are a free mix with no Outsider shift to speak of, so the 2 that part 1
-- gave them when the Baron was in play is unknown (null), not a shift that happened.
update game_setup gs set outsider_shift = null
from games g
where g.id = gs.game_id and g.player_count < 5 and gs.baron_in_play and gs.outsider_shift is not null;
