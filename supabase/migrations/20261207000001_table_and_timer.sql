-- Plan 10: the table screen and the day timer.

-- The table screen's doorbell channel (a long random name). The table shows only public facts,
-- and the channel carries no data, but its name is still left out of the export.
alter table games
  add column table_channel_key text not null
  default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
create unique index games_table_channel_key on games (table_channel_key);

-- When the day timer ends. Empty when no timer is set. Every screen counts down to it itself.
alter table games add column day_timer_ends_at timestamptz;
