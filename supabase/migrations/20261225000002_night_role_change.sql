-- A player who becomes the Demon after choosing can still act in the Demon's place.
-- Keep both existing phone upsert keys intact while the app is being deployed.
alter table night_prompts drop constraint night_prompts_kind_check,
  add constraint night_prompts_kind_check check (kind in ('dusk', 'triggered', 'repeat', 'after_swap'));

alter table night_actions
  add column after_swap_phase phase_label,
  drop constraint night_actions_one_phase,
  add constraint night_actions_one_phase check (num_nonnulls(phase, repeat_phase, after_swap_phase) = 1);
create unique index night_actions_after_swap_by_player on night_actions (game_id, after_swap_phase, player_id)
  where after_swap_phase is not null;

-- The Storyteller now sees the result as soon as the choice resolves.
update characters
set hints = array['A healthy Snake Charmer who picks a living Demon swaps roles and alignments automatically. The new Snake Charmer is poisoned.']
where id = 'snakecharmer';
