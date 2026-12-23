-- Record ability decisions under the game lock. Seat references preserve the history when players leave.
create table traveller_ability_actions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games(id),
  phase phase_label not null,
  seat_id uuid not null references seats(id),
  ability text not null,
  target_seat_id uuid references seats(id),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index traveller_abilities_by_game on traveller_ability_actions (game_id, ability, phase);
alter table traveller_ability_actions enable row level security;

alter table nominations
  alter column nominator_id drop not null,
  add column tallied_at timestamptz,
  add column additional_execution boolean not null default false,
  add column judgment text check (judgment in ('pass', 'fail')),
  add column executed_player_id uuid references players(id);

alter table votes
  add column weight int not null default 1 check (weight in (-3, -1, 1, 3)),
  add column beggar_spent_at timestamptz;

alter type effect add value if not exists 'sober';

alter table night_prompts drop constraint night_prompts_kind_check,
  add constraint night_prompts_kind_check check (kind in ('dusk', 'triggered', 'repeat'));

-- Keep the three-column key used by the deployed phone upsert. Store repeat turns
-- under their own phase column and key so they can coexist with ordinary turns.
alter table night_actions
  add column repeat_phase phase_label,
  alter column phase drop not null,
  add constraint night_actions_one_phase check ((phase is null) <> (repeat_phase is null));
create unique index night_actions_repeat_by_player on night_actions (game_id, repeat_phase, player_id)
  where repeat_phase is not null;

alter table info_given add column ability_repeat boolean not null default false;

alter table exiles add column applied_effect_ids uuid[] not null default '{}';
