-- Character choices for the numbered seats, including seats that nobody has joined yet.
create table game_setup_drafts (
  game_id uuid primary key references games (id) on delete cascade,
  draft jsonb not null check (jsonb_typeof(draft) = 'object')
);

alter table game_setup_drafts enable row level security;
