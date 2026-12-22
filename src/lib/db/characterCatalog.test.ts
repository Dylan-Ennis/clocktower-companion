import { charactersForScript } from '@/lib/characters';
import { createTestDb } from '@/server/testDb';

it('migrates the complete role rosters and ability descriptions for all three scripts', async () => {
  const db = await createTestDb();
  for (const scriptId of ['trouble-brewing', 'bad-moon-rising', 'sects-and-violets']) {
    const { rows } = await db.query(
      `select c.id, c.name, c.team, c.default_alignment as "defaultAlignment", c.edition,
              c.first_night_order as "firstNightOrder", c.other_night_order as "otherNightOrder",
              c.action_type as "actionType", c.can_target_self as "canTargetSelf",
              c.prompt_title as "promptTitle", c.wake, c.trigger, c.ability_text as "abilityText", c.hints
       from script_characters sc join characters c on c.id = sc.character_id
       where sc.script_id = $1`, [scriptId]);
    const roles = charactersForScript(scriptId);
    expect(rows).toHaveLength(roles.length);
    const actualById = new Map(rows.map(row => [row.id, row]));
    for (const { id, name, team, defaultAlignment, edition, firstNightOrder, otherNightOrder, actionType,
      canTargetSelf, promptTitle, wake, trigger, abilityText, hints } of roles) {
      expect(actualById.get(id), id).toEqual({
        id, name, team, defaultAlignment, edition, firstNightOrder, otherNightOrder, actionType,
        canTargetSelf, promptTitle, wake, trigger, abilityText, hints,
      });
    }
  }
});
