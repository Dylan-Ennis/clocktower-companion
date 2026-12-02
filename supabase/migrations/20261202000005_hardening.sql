-- Plan 7 hardening.

-- Who did something: the Storyteller, the system, or a seat (by its id).
alter table events add constraint events_actor_known
  check (actor ~ '^(st|system|seat:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');

-- The moment each row was written (clock_timestamp, not the transaction start), so two deaths
-- or two nominations in one transaction still have an order.
alter table deaths add column created_at timestamptz not null default clock_timestamp();
alter table nominations alter column created_at set default clock_timestamp();

-- Backstop: tables added by later migrations are closed to the public API roles by default too.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated, public;
