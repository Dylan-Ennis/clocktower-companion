-- Exiling a Traveller: the group's decision, kept apart from nominations and executions.
alter type death_cause add value if not exists 'exile';

-- An official Traveller's id. Empty for a Custom one, and for seats added before this.
alter table seats
  add column traveller_type text,
  add constraint traveller_type_only_for_travellers check (is_traveller or traveller_type is null);

-- One call per Traveller per day. No outcome means the phones are still answering.
create table exiles (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase text not null,
  traveller_id uuid not null references players (id),
  called_by_id uuid references players (id),
  support_count int not null default 0 check (support_count >= 0),
  player_count int not null check (player_count > 0),
  needed int not null check (needed > 0),
  outcome text check (outcome in ('passed', 'passed_survived', 'failed', 'cancelled')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  check ((outcome is null) = (closed_at is null))
);
-- A cancelled call doesn't use up the day's one.
create unique index one_exile_per_traveller_per_day on exiles (game_id, phase, traveller_id) where outcome is distinct from 'cancelled';
create unique index one_open_exile_per_game on exiles (game_id) where outcome is null;

-- Each player's answer on their phone (online games).
create table exile_supports (
  exile_id uuid not null references exiles (id) on delete cascade,
  player_id uuid not null references players (id),
  supported boolean not null,
  answered_at timestamptz not null default now(),
  primary key (exile_id, player_id)
);

alter table exiles enable row level security;
alter table exile_supports enable row level security;
