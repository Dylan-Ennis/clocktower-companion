-- Plan 3: the night.
-- night_prompts is the dusk snapshot: one row per seat per night (plus any triggered prompt).
-- The ST checklist, the phones' player lists and every pre-fill are built from it, so a
-- kill confirmed mid-night never changes what other phones see before dawn.

-- The Storyteller's doorbell channel (a long random name, never shown to players).
alter table games
  add column st_channel_key text not null
  default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
create unique index games_st_channel_key on games (st_channel_key);

create table night_prompts (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label not null check (phase like 'N%'),
  seat_id uuid not null references seats (id),
  kind text not null check (kind in ('dusk', 'triggered')),
  -- The seat's real character at dusk, and the one it acts as (the Drunk acts as their shown Townsfolk).
  character_id text not null references characters (id),
  acting_character_id text not null references characters (id),
  alive_at_dusk boolean not null,
  title text not null,
  header text,
  choose_count integer not null check (choose_count in (1, 2)),
  allow_self boolean not null,
  record_as text not null check (record_as in ('night_action', 'suspicion')),
  -- The ST's poisoned call for this seat tonight: null follows the Poisoner.
  st_poisoned boolean,
  sent_at timestamptz not null default now(),
  submitted_at timestamptz,
  closed_at timestamptz,
  unique (game_id, phase, seat_id, kind)
);

alter table night_prompts enable row level security;
revoke all on table night_prompts from anon, authenticated;
grant select, insert, update, delete on table night_prompts to service_role;
