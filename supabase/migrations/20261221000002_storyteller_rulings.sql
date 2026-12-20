-- Storyteller executions can happen outside a nomination, including against an already dead seat.
alter type day_ability_result add value if not exists 'storyteller_execution';

-- One seat may change roles several times in the same night. Preserve the order for new changes.
alter table role_changes add column if not exists recorded_at timestamptz;
alter table role_changes alter column recorded_at set default clock_timestamp();
