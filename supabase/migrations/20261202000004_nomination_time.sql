-- When each nomination was made, so the day log keeps its order and the Virgin's first nomination is known.
alter table nominations add column created_at timestamptz not null default now();
