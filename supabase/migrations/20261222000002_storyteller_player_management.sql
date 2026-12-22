-- The existing departure timestamp now also applies to regular seats.
alter table seats
  drop constraint traveller_details_only_for_travellers,
  add constraint traveller_details_only_for_travellers
    check (is_traveller or (traveller_role is null and traveller_ability is null));

-- Keep a skipped turn settled if the Storyteller restores the seat before voting closes.
alter table nominations
  add column voting_departures jsonb not null default '{}'::jsonb
    check (jsonb_typeof(voting_departures) = 'object');
