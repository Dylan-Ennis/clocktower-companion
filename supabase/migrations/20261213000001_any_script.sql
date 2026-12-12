-- Any script: the database learns who or what caused each event, which characters are in a
-- game's pool, and revivals. Safe for the code that is live: it only adds nullable columns, new
-- tables and enum values, and nothing uses them until the new code does. No new enum value is used
-- in this file (Postgres refuses that inside the transaction that adds it).

-- ---------------------------------------------------------------- new enum values
alter type death_cause add value if not exists 'ability';
alter type effect add value if not exists 'safe';
alter type effect add value if not exists 'appears_dead';
alter type effect add value if not exists 'grandchild';
alter type effect add value if not exists 'used';
alter type effect add value if not exists 'exorcised';
alter type role_change_cause add value if not exists 'ability';
alter type night_outcome add value if not exists 'blocked';
alter type night_outcome add value if not exists 'exorcised';
alter type night_outcome add value if not exists 'no_action';
alter type info_type add value if not exists 'characters';
alter type info_type add value if not exists 'players';
alter type win_reason add value if not exists 'mastermind_good_executed';
alter type win_reason add value if not exists 'mastermind_evil_executed';
alter type win_reason add value if not exists 'mastermind_no_execution';

-- ---------------------------------------------------------------- new columns
-- How many Outsiders the setup moved (the Baron adds two). Null where unknown.
alter table game_setup add column outsider_shift integer;

-- Which character's ability caused the row, and which confirmed night step wrote it
-- (so undoing a step removes exactly that step's rows).
alter table deaths add column source_character_id text references characters (id);
alter table deaths add column step_action_id uuid references night_actions (id);

alter table status_effects add column source_character_id text references characters (id);
alter table status_effects add column ends_phase phase_label;
alter table status_effects add column step_action_id uuid references night_actions (id);

alter table role_changes add column source_character_id text references characters (id);
alter table role_changes add column step_action_id uuid references night_actions (id);

-- The character whose ability stopped this one (e.g. the Monk's protection).
alter table night_actions add column blocked_by_character_id text references characters (id);

-- ---------------------------------------------------------------- new tables
-- Which of the script's characters are in a game's pool. Null means not decided (all of them).
create table game_characters (
  game_id uuid not null references games (id),
  character_id text not null references characters (id),
  in_pool boolean,
  primary key (game_id, character_id)
);

create table revivals (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null,
  player_id uuid not null references players (id),
  source_character_id text not null references characters (id),
  step_action_id uuid references night_actions (id)
);

alter table game_characters enable row level security;
revoke all on table game_characters from anon, authenticated;
grant select, insert, update, delete on table game_characters to service_role;

alter table revivals enable row level security;
revoke all on table revivals from anon, authenticated;
grant select, insert, update, delete on table revivals to service_role;

-- ---------------------------------------------------------------- back-fills (old games are all Trouble Brewing)
update deaths set source_character_id = case cause::text
  when 'demon_kill' then 'imp'
  when 'starpass_self_kill' then 'imp'
  when 'slayer_shot' then 'slayer'
  when 'virgin_trigger' then 'virgin'
end
where source_character_id is null and cause::text in ('demon_kill', 'starpass_self_kill', 'slayer_shot', 'virgin_trigger');

update game_setup set outsider_shift = case when baron_in_play then 2 else 0 end where outsider_shift is null;

insert into game_characters (game_id, character_id)
select g.id, sc.character_id
from games g
join script_characters sc on sc.script_id = g.script_id
on conflict do nothing;
