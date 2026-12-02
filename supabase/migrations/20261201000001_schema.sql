-- Clocktower Companion schema.
-- Access model: phones never talk to the database. Every table has RLS enabled with
-- no policies, anon/authenticated get nothing, and only the server (service_role) is granted.

-- ---------------------------------------------------------------- enums
create type team as enum ('townsfolk', 'outsider', 'minion', 'demon', 'traveller');
create type alignment as enum ('good', 'evil');
create type action_type as enum ('choose_one_player', 'choose_two_players', 'info_only', 'on_death',
  'see_grimoire', 'receive_only', 'day_ability', 'none');
create type wake as enum ('dusk', 'triggered');
create type game_status as enum ('lobby', 'setup', 'in_progress', 'ended');
create type win_reason as enum ('demon_executed', 'demon_killed_by_slayer', 'final_two', 'saint_executed',
  'mayor_win', 'other');
create type death_cause as enum ('demon_kill', 'execution', 'slayer_shot', 'starpass_self_kill',
  'virgin_trigger', 'other');
create type effect as enum ('poisoned', 'protected', 'drunk', 'master', 'red_herring');
create type info_type as enum ('two_players_one_character', 'number', 'character', 'grimoire',
  'minion_info', 'demon_info', 'role', 'role_reminder');
create type info_truth as enum ('true', 'false', 'n_a');
create type role_change_cause as enum ('starpass', 'scarlet_woman', 'other');
create type day_ability_result as enum ('slayer_hit', 'slayer_miss', 'virgin_triggered', 'no_effect');
create type night_outcome as enum ('kill_succeeded', 'blocked_by_monk', 'blocked_by_soldier',
  'mayor_redirect', 'poisoned_no_effect', 'not_triggered', 'recorded');
create type logging_level as enum ('light', 'full');
create type info_view_mode as enum ('view_once');
create type team_side as enum ('good', 'evil');

-- N1, D1, N2, ... used by every row that happens during play.
create domain phase_label as text check (value ~ '^[ND][1-9][0-9]*$');

-- ---------------------------------------------------------------- reference data
create table characters (
  id text primary key,
  name text not null,
  team team not null,
  default_alignment alignment not null,
  edition text not null,
  first_night_order integer,
  other_night_order integer,
  action_type action_type not null,
  can_target_self boolean not null,
  prompt_title text,
  wake wake not null,
  trigger text,
  ability_text text not null check (char_length(ability_text) <= 200),
  hints text[] not null default '{}'
);

create table scripts (
  id text primary key,
  name text not null,
  is_official boolean not null,
  source_json jsonb not null
);

create table script_characters (
  script_id text not null references scripts (id),
  character_id text not null references characters (id),
  primary key (script_id, character_id)
);

-- ---------------------------------------------------------------- people
create table groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  group_code text not null unique,
  admin_code_hash text not null,
  created_at timestamptz not null default now()
);

create table players (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups (id),
  display_name text not null,
  name_key text not null,
  created_at timestamptz not null default now(),
  unique (group_id, name_key)
);

-- ---------------------------------------------------------------- one row per game
create table games (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups (id),
  room_code text not null,
  st_code_hash text not null,
  script_id text not null references scripts (id),
  storyteller_player_id uuid references players (id),
  player_count integer not null check (player_count between 5 and 15),
  traveller_count integer not null default 0,
  townsfolk_count integer,
  outsider_count integer,
  minion_count integer,
  demon_count integer,
  info_view_mode info_view_mode not null default 'view_once',
  logging_level logging_level not null default 'light',
  current_phase phase_label,
  started_at timestamptz,
  ended_at timestamptz,
  status game_status not null default 'lobby',
  winning_team team_side,
  win_reason win_reason,
  final_day integer,
  final_alive_count integer,
  is_practice boolean not null default false,
  notes text,
  created_at timestamptz not null default now()
);
create unique index games_room_code_active on games (room_code) where status <> 'ended';

create table game_setup (
  game_id uuid primary key references games (id),
  demon_bluff_1 text references characters (id),
  demon_bluff_2 text references characters (id),
  demon_bluff_3 text references characters (id),
  red_herring_player_id uuid references players (id),
  drunk_shown_character_id text references characters (id),
  baron_in_play boolean not null default false,
  setup_notes text
);

-- ---------------------------------------------------------------- one row per player per game
create table seats (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  player_id uuid not null references players (id),
  seat_number integer not null,
  seat_token_hash text not null,
  channel_key text not null unique,
  starting_character_id text references characters (id),
  starting_alignment alignment,
  current_character_id text references characters (id),
  current_alignment alignment,
  drunk_shown_character_id text references characters (id),
  final_character_id text references characters (id),
  final_alignment alignment,
  is_traveller boolean not null default false,
  is_alive boolean not null default true,
  died_in_phase phase_label,
  death_cause death_cause,
  survived boolean,
  ghost_vote_used boolean not null default false,
  experience_note text,
  released_at timestamptz,
  unique (game_id, player_id),
  unique (game_id, seat_number) deferrable initially deferred
);

-- ---------------------------------------------------------------- events during play
create table phases (
  game_id uuid not null references games (id),
  phase phase_label not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  alive_count_at_start integer not null,
  primary key (game_id, phase)
);

create table night_actions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null,
  player_id uuid not null references players (id),
  character_id_used text not null references characters (id),
  target_1_id uuid references players (id),
  target_2_id uuid references players (id),
  submitted_at timestamptz not null default now(),
  was_poisoned boolean not null default false,
  was_drunk boolean not null default false,
  ability_worked boolean,
  outcome night_outcome,
  unique (game_id, phase, player_id)
);

create table status_effects (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null,
  player_id uuid not null references players (id),
  effect effect not null,
  source_player_id uuid references players (id)
);

create table info_given (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null,
  player_id uuid not null references players (id),
  info_type info_type not null,
  shown_player_1_id uuid references players (id),
  shown_player_2_id uuid references players (id),
  shown_character_id text references characters (id),
  shown_number integer,
  info_text text,
  info_is_true info_truth not null default 'n_a',
  registered_as_note text,
  sent_at timestamptz not null default now(),
  released_at timestamptz,
  viewed_at timestamptz
);

create table role_changes (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null,
  player_id uuid not null references players (id),
  from_character_id text references characters (id),
  to_character_id text references characters (id),
  from_alignment alignment,
  to_alignment alignment,
  cause role_change_cause not null
);

create table deaths (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null,
  player_id uuid not null references players (id),
  cause death_cause not null,
  caused_by_player_id uuid references players (id)
);

create table suspicion_picks (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null,
  player_id uuid not null references players (id),
  suspected_player_id uuid not null references players (id),
  unique (game_id, phase, player_id)
);

-- ---------------------------------------------------------------- day phase
create table nominations (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null,
  nominator_id uuid not null references players (id),
  nominee_id uuid not null references players (id),
  vote_count integer not null,
  alive_count integer not null,
  threshold_needed integer not null,
  on_the_block boolean not null default false,
  executed boolean not null default false
);

create table votes (
  id uuid primary key default gen_random_uuid(),
  nomination_id uuid not null references nominations (id),
  voter_id uuid not null references players (id),
  voted_yes boolean not null,
  was_ghost_vote boolean not null default false,
  unique (nomination_id, voter_id)
);

create table day_abilities (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null,
  player_id uuid not null references players (id),
  character_id text not null references characters (id),
  target_id uuid references players (id),
  result day_ability_result not null
);

-- Append-only log of everything; the game can be rebuilt from it.
create table events (
  id bigint generated always as identity primary key,
  game_id uuid not null references games (id),
  phase phase_label,
  at timestamptz not null default now(),
  actor text not null,
  type text not null,
  payload jsonb not null default '{}'
);

-- ---------------------------------------------------------------- access
alter table characters enable row level security;
alter table scripts enable row level security;
alter table script_characters enable row level security;
alter table groups enable row level security;
alter table players enable row level security;
alter table games enable row level security;
alter table game_setup enable row level security;
alter table seats enable row level security;
alter table phases enable row level security;
alter table night_actions enable row level security;
alter table status_effects enable row level security;
alter table info_given enable row level security;
alter table role_changes enable row level security;
alter table deaths enable row level security;
alter table suspicion_picks enable row level security;
alter table nominations enable row level security;
alter table votes enable row level security;
alter table day_abilities enable row level security;
alter table events enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select, insert, update, delete on table characters to service_role;
grant select, insert, update, delete on table scripts to service_role;
grant select, insert, update, delete on table script_characters to service_role;
grant select, insert, update, delete on table groups to service_role;
grant select, insert, update, delete on table players to service_role;
grant select, insert, update, delete on table games to service_role;
grant select, insert, update, delete on table game_setup to service_role;
grant select, insert, update, delete on table seats to service_role;
grant select, insert, update, delete on table phases to service_role;
grant select, insert, update, delete on table night_actions to service_role;
grant select, insert, update, delete on table status_effects to service_role;
grant select, insert, update, delete on table info_given to service_role;
grant select, insert, update, delete on table role_changes to service_role;
grant select, insert, update, delete on table deaths to service_role;
grant select, insert, update, delete on table suspicion_picks to service_role;
grant select, insert, update, delete on table nominations to service_role;
grant select, insert, update, delete on table votes to service_role;
grant select, insert, update, delete on table day_abilities to service_role;
grant select, insert on table events to service_role;
-- In case project defaults granted more: the log stays append-only.
revoke update, delete, truncate on table events from service_role;
grant usage, select on all sequences in schema public to service_role;
