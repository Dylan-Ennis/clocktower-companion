-- A Custom script is a per-game selection from the existing character catalogue.
insert into scripts (id, name, is_official, source_json)
values ('custom', 'Custom', false, '{"id":"custom","name":"Custom","isOfficial":false}'::jsonb);

alter table games add column custom_role_ids text[];
alter table games add constraint games_custom_script_has_roster check (
  (script_id = 'custom' and custom_role_ids is not null and cardinality(custom_role_ids) > 0)
  or (script_id <> 'custom' and custom_role_ids is null)
);
