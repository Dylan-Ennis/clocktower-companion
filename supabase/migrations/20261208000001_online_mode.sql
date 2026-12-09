-- Online mode: phone voting, the town square chat and private chats.
-- Safe for the code that is live: it only adds a column with a default, nullable columns and new
-- tables, and nothing uses them until the new code does.

create type play_mode as enum ('in_person', 'online');
alter table games add column play_mode play_mode not null default 'in_person';

-- A phone vote: started by the Storyteller, closed once every voter has had their turn.
alter table nominations add column voting_started_at timestamptz;
alter table nominations add column voting_closed_at timestamptz;
-- Who votes, in order (seat ids), fixed when the vote starts.
alter table nominations add column voting_order uuid[];
-- When a phone vote was cast; null for votes the Storyteller entered, and for missed turns.
alter table votes add column voted_at timestamptz;

-- A private chat between 2 or 3 players. The same members keep one conversation.
create table conversations (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  created_at timestamptz not null default clock_timestamp()
);
create index conversations_game on conversations (game_id);

create table conversation_members (
  conversation_id uuid not null references conversations (id),
  player_id uuid not null references players (id),
  primary key (conversation_id, player_id)
);

create type chat_kind as enum ('message', 'private_notice');

-- Every chat message. conversation_id null is the town square; sender null is the Storyteller.
create table chat_messages (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references games (id),
  phase phase_label,
  sender_player_id uuid references players (id),
  conversation_id uuid references conversations (id),
  kind chat_kind not null default 'message',
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default clock_timestamp()
);
create index chat_messages_game on chat_messages (game_id, created_at);

alter table conversations enable row level security;
alter table conversation_members enable row level security;
alter table chat_messages enable row level security;
