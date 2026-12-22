-- This shared seat type stays outside every script's starting bag.
insert into characters (id, name, team, default_alignment, edition, action_type, can_target_self, wake, ability_text)
values ('traveller', 'Traveller', 'traveller', 'good', 'shared', 'none', false, 'dusk', 'The Storyteller runs this ability.');

alter table seats
  add column traveller_role text,
  add column traveller_ability text,
  add column traveller_departed_at timestamptz,
  add constraint traveller_details_only_for_travellers
    check (is_traveller or (traveller_role is null and traveller_ability is null and traveller_departed_at is null));
