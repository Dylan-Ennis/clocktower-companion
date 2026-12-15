-- Bad Moon Rising engine: wider phone prompts, more night-action targets and the new enum values.
-- Safe for the code that is live: it only adds enum values and columns with defaults, and widens one
-- check, so old rows and old code still pass. No new enum value is used in this file (Postgres refuses
-- that inside the transaction that adds it); the seed in 20261214000002 is the first user.

-- ---------------------------------------------------------------- new enum values
alter type action_type add value if not exists 'choose_character';
alter type action_type add value if not exists 'choose_player_and_character';
alter type day_ability_result add value if not exists 'execution_survived';
alter type day_ability_result add value if not exists 'gossip_true';
alter type day_ability_result add value if not exists 'gossip_false';
alter type day_ability_result add value if not exists 'gossip_unsure';
alter type day_ability_result add value if not exists 'moonchild_pick';

-- ---------------------------------------------------------------- phone prompts
-- A prompt may now ask for 0 to 3 players (the Po picks nobody, one or three).
alter table night_prompts drop constraint if exists night_prompts_choose_count_check;
alter table night_prompts add constraint night_prompts_choose_count_check check (choose_count between 0 and 3);

-- The player may submit "nobody".
alter table night_prompts add column if not exists optional boolean not null default false;
-- The phone also shows the script's character list.
alter table night_prompts add column if not exists choose_character boolean not null default false;
-- Which players the phone offers.
alter table night_prompts add column if not exists targets_must_be text not null default 'any'
  check (targets_must_be in ('any', 'alive', 'dead'));
-- Seats that cannot be picked (for example last night's pick).
alter table night_prompts add column if not exists not_seat_ids uuid[] not null default '{}';
-- A prompt that stays hidden until another seat has submitted, and when it was let through.
alter table night_prompts add column if not exists waits_for_seat_id uuid references seats (id);
alter table night_prompts add column if not exists released_at timestamptz;

-- ---------------------------------------------------------------- night actions and info
alter table night_actions add column if not exists target_3_id uuid references players (id);
alter table night_actions add column if not exists target_character_id text references characters (id);
-- What the app suggested for this step, so a later change can mark the step "out of date".
alter table night_actions add column if not exists prefill_key text;

-- Which confirmed night step wrote the info row (so undoing the step removes it).
alter table info_given add column if not exists step_action_id uuid references night_actions (id);

-- The full lists an info row shows, in order. They hold the whole answer for info types
-- characters (shown_character_ids), players (shown_player_ids, with shown_character_id for the
-- character they are told about) and a fake demon_info (shown_player_ids: the Minions shown,
-- shown_character_ids: the bluffs shown). Null for every other row. shown_player_1_id,
-- shown_player_2_id and shown_character_id keep the first entries.
alter table info_given add column if not exists shown_player_ids uuid[];
alter table info_given add column if not exists shown_character_ids text[];
