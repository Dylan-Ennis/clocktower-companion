import { createTestDb } from '@/server/testDb';
import { dawn, openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, nightView, reopenPrompt, sendTrigger, setPoisonOverride, type NightRowCharacter } from '@/server/nightSt';
import { phoneView, revealNext } from '@/server/phone';
import { dayView, markDeath, undoDeath } from '@/server/day';
import { loadInfoContext, sendInfo, setRavenPreset } from '@/server/nightInfo';
import { stView } from '@/server/stView';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import type { Db } from '@/server/db';

let db: Db;
let g: StartedGame;
// 10 players, 7/0/2/1.
const TEN = ['monk', 'ravenkeeper', 'soldier', 'mayor', 'empath', 'chef', 'washerwoman', 'poisoner', 'scarletwoman', 'imp'];

const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e);
const id = (c: string) => g.seatOf(c).id;
const submit = async (who: string, ...targets: string[]) => {
  const p = (await openPrompt(db, g.seatOf(who)))!;
  return submitPrompt(db, g.seatOf(who), { promptId: p.promptId, targetSeatIds: targets.map(id) });
};
const row = async (actingAs: string) =>
  (await nightView(db, g.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === actingAs)!;
const seatState = async (c: string) =>
  (await db.query<{ is_alive: boolean; current_character_id: string; death_cause: string | null }>(
    'select is_alive, current_character_id, death_cause from seats where id = $1', [id(c)])).rows[0];
const count = async (sql: string) => (await db.query(sql, [g.gameId])).rows.length;

beforeEach(async () => {
  db = await createTestDb();
  g = await startedGame(db, TEN);
  await openNight(db, g.gameId);
  await dawn(db, g.gameId);
  for (const s of g.seats) await revealNext(db, s); // night 1's dawn cards
  await openNight(db, g.gameId); // N2
});

describe('nightView', () => {
  it('lists the night in official order, with live submissions', async () => {
    const v = await nightView(db, g.gameId);
    expect(v).toMatchObject({ phase: 'N2', isNight: true, promptsOpen: true, canDusk: false, canDawn: true });
    expect(v.rows.map(r => (r.kind === 'special' ? r.step : r.actingAs))).toEqual(['dusk', 'poisoner', 'monk', 'imp', 'ravenkeeper', 'empath', 'dawn']);
    expect(v.progress).toEqual({ submitted: 0, total: 10, waitingOnSeatIds: g.seats.map(s => s.id) });
    expect((await row('imp')).kill).toEqual({ suggestion: null, confirmed: null, locked: false });
    expect((await row('ravenkeeper')).trigger).toEqual({ state: 'not_triggered', submission: null });

    await submit('monk', 'empath');
    await submit('chef', 'imp');
    const after = await nightView(db, g.gameId);
    expect(after.progress.submitted).toBe(2);
    expect(after.progress.waitingOnSeatIds).not.toContain(id('monk'));
    expect((await row('monk')).submission?.targetSeatIds).toEqual([id('empath')]);
    expect((await row('monk')).realPrompt).toBe(true);
    expect((await row('empath')).realPrompt).toBe(false);
  });

  it('pre-fills the kill from the Monk and the Poisoner', async () => {
    await submit('monk', 'empath');
    await submit('imp', 'empath');
    expect((await row('imp')).kill?.suggestion).toEqual({ outcome: 'blocked_by_monk', diedSeatId: null, newImpSeatId: null, mayorTargeted: false });
    await submit('poisoner', 'monk');
    expect((await row('monk')).poisonedBy).toBe('poisoner');
    expect((await row('imp')).kill?.suggestion).toMatchObject({ outcome: 'kill_succeeded', diedSeatId: id('empath') });
  });

  it('follows the Storyteller’s poison call', async () => {
    await submit('imp', 'empath');
    await setPoisonOverride(db, g.gameId, id('imp'), true);
    const imp = await row('imp');
    expect(imp).toMatchObject({ poisonedBy: 'storyteller', poisonOverride: true, worked: false });
    expect(imp.kill?.suggestion?.outcome).toBe('poisoned_no_effect');
    await setPoisonOverride(db, g.gameId, id('imp'), null);
    expect((await row('imp')).kill?.suggestion?.outcome).toBe('kill_succeeded');
  });

  it('is part of the grimoire only while the game runs', async () => {
    expect((await stView(db, g.gameId)).night?.phase).toBe('N2');
    expect((await stView(db, g.gameId)).game.channelKey).toMatch(/.{30,}/);
  });
});

describe('the Imp’s kill and the Ravenkeeper', () => {
  it('kills the Ravenkeeper, who can then be sent their silent prompt', async () => {
    await submit('imp', 'ravenkeeper');
    expect((await errOf(sendTrigger(db, g.gameId, id('ravenkeeper'))))?.code).toBe('INVALID_STATE');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('ravenkeeper'), newImpSeatId: null });
    expect(await seatState('ravenkeeper')).toMatchObject({ is_alive: false, death_cause: 'demon_kill' });
    expect(await count(`select 1 from deaths where game_id = $1 and phase = 'N2' and cause = 'demon_kill'`)).toBe(1);
    expect((await row('ravenkeeper')).trigger?.state).toBe('ready');
    expect((await row('imp')).kill?.confirmed).toEqual({ outcome: 'kill_succeeded', diedSeatId: id('ravenkeeper'), newImpSeatId: null });
    await expect(dawn(db, g.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE' });

    const r = await sendTrigger(db, g.gameId, id('ravenkeeper'));
    expect(r.ring).toContain(g.seatOf('ravenkeeper').channelKey);
    expect(r.ring).toHaveLength(2);
    expect((await row('ravenkeeper')).trigger?.state).toBe('sent');
    await expect(dawn(db, g.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await row('imp')).kill?.locked).toBe(true);
    expect((await errOf(sendTrigger(db, g.gameId, id('ravenkeeper'))))?.code).toBe('INVALID_STATE');

    // The decoy came first at dusk; once that's done, the Ravenkeeper's real prompt is next.
    await submit('ravenkeeper', 'chef');
    expect((await openPrompt(db, g.seatOf('ravenkeeper')))?.title).toBe('You died tonight. Choose a player to learn their character.');
    await submit('ravenkeeper', 'imp');
    expect((await row('ravenkeeper')).trigger).toMatchObject({ state: 'submitted', submission: { targetSeatIds: [id('imp')] } });

    const e = await errOf(confirmKill(db, g.gameId, { outcome: 'blocked_by_monk', diedSeatId: null, newImpSeatId: null }));
    expect(e?.code).toBe('KILL_LOCKED');
  });

  it('honours late Monk protection after the Ravenkeeper answered and lets the Storyteller reach dawn', async () => {
    const raven = g.seatOf('ravenkeeper');
    await submit('poisoner', 'chef');
    await submit('ravenkeeper', 'chef'); // dusk decoy
    await submit('imp', 'ravenkeeper');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: raven.id, newImpSeatId: null });
    await sendTrigger(db, g.gameId, raven.id);
    await submit('ravenkeeper', 'imp');
    expect((await row('ravenkeeper')).raven?.answer).toMatchObject({ shownCharacterId: 'imp' });
    expect(await revealNext(db, raven)).toBeNull();

    const change = await submit('monk', 'ravenkeeper');
    expect((await nightView(db, g.gameId)).canDawn).toBe(true);
    expect(change.ring).toContain(raven.channelKey);
    expect((await row('imp')).kill).toMatchObject({
      locked: false, outOfDate: false, confirmed: { outcome: 'blocked_by_monk', diedSeatId: null, newImpSeatId: null },
    });
    expect(await row('ravenkeeper')).toMatchObject({
      diedTonight: false, trigger: { state: 'not_triggered', submission: null }, raven: { answer: null },
    });
    expect(await seatState('ravenkeeper')).toMatchObject({ is_alive: true, death_cause: null });
    expect(await count("select 1 from night_actions where game_id = $1 and phase = 'N2' and character_id_used = 'ravenkeeper'")).toBe(0);
    expect(await count("select 1 from suspicion_picks where game_id = $1 and phase = 'N2'")).toBe(1);

    await dawn(db, g.gameId);
    expect(await dayView(db, g.gameId)).toMatchObject({ phase: 'D2', aliveCount: 10, diedLastNightSeatIds: [] });
    expect(await phoneView(db, raven)).toMatchObject({ life: { dead: false, ghostVoteUsed: false } });
    expect(await revealNext(db, raven)).toMatchObject({ kind: 'nothing' });
    expect(await revealNext(db, raven)).toBeNull();
    expect(await revealNext(db, g.seatOf('monk'))).toMatchObject({ kind: 'nothing' });
    expect(await count("select 1 from status_effects where game_id = $1 and phase = 'N2' and effect = 'protected'")).toBe(1);
  });

  const redirectToRavenkeeper = async () => {
    const raven = g.seatOf('ravenkeeper');
    await submit('ravenkeeper', 'chef');
    await submit('imp', 'mayor');
    await confirmKill(db, g.gameId, { outcome: 'mayor_redirect', diedSeatId: raven.id, newImpSeatId: null });
    await sendTrigger(db, g.gameId, raven.id);
    return raven;
  };

  it('returns the attack to the Mayor if the Poisoner chooses them after the Ravenkeeper answers', async () => {
    await submit('monk', 'chef');
    const raven = await redirectToRavenkeeper();
    const mayor = g.seatOf('mayor');
    await submit('ravenkeeper', 'imp');
    expect((await row('ravenkeeper')).raven?.answer).toMatchObject({ shownCharacterId: 'imp' });
    expect((await row('imp')).kill?.locked).toBe(true);

    const change = await submit('poisoner', 'mayor');
    expect((await nightView(db, g.gameId)).canDawn).toBe(true);
    expect(change.ring).toContain(raven.channelKey);
    expect((await row('imp')).kill).toMatchObject({ locked: false, outOfDate: false });
    expect((await row('imp')).kill?.confirmed).toEqual({ outcome: 'kill_succeeded', diedSeatId: mayor.id, newImpSeatId: null });
    expect(await row('ravenkeeper')).toMatchObject({
      diedTonight: false, trigger: { state: 'not_triggered', submission: null }, raven: { answer: null },
    });
    expect(await seatState('ravenkeeper')).toMatchObject({ is_alive: true, death_cause: null });
    expect(await seatState('mayor')).toMatchObject({ is_alive: false, death_cause: 'demon_kill' });
    expect(await phoneView(db, mayor)).toMatchObject({ life: { dead: false } });
    expect(await revealNext(db, raven)).toBeNull();

    await dawn(db, g.gameId);
    expect(await dayView(db, g.gameId)).toMatchObject({ phase: 'D2', aliveCount: 9, diedLastNightSeatIds: [mayor.id] });
    expect(await phoneView(db, mayor)).toMatchObject({ life: { dead: true, ghostVoteUsed: false } });
    expect(await phoneView(db, raven)).toMatchObject({ life: { dead: false, ghostVoteUsed: false } });
    expect(await revealNext(db, raven)).toMatchObject({ kind: 'nothing' });
    expect(await revealNext(db, raven)).toBeNull();
    expect(await count("select 1 from deaths where game_id = $1 and phase = 'N2'")).toBe(1);
    expect(await count("select 1 from night_actions where game_id = $1 and phase = 'N2' and character_id_used = 'ravenkeeper'")).toBe(0);
  });

  it('closes the outstanding Ravenkeeper prompt if the Mayor is poisoned before the answer', async () => {
    const raven = await redirectToRavenkeeper();
    const prompt = (await openPrompt(db, raven))!;
    await submit('poisoner', 'mayor');
    expect(await openPrompt(db, raven)).toBeNull();
    await expect(submitPrompt(db, raven, { promptId: prompt.promptId, targetSeatIds: [id('imp')] }))
      .rejects.toMatchObject({ code: 'PROMPT_CLOSED' });
    await dawn(db, g.gameId);
    expect(await dayView(db, g.gameId)).toMatchObject({ diedLastNightSeatIds: [id('mayor')] });
    expect(await revealNext(db, raven)).toMatchObject({ kind: 'nothing' });
  });

  it('finishes a saved night with a poisoned Mayor and a locked Ravenkeeper redirect', async () => {
    await submit('poisoner', 'chef');
    const raven = await redirectToRavenkeeper();
    await submit('ravenkeeper', 'imp');
    // Simulate the previous version saving the poison choice without resolving the redirect.
    await db.query("update night_actions set target_1_id = $2 where game_id = $1 and phase = 'N2' and character_id_used = 'poisoner'",
      [g.gameId, g.seatOf('mayor').playerId]);
    expect((await nightView(db, g.gameId)).canDawn).toBe(true);
    expect((await row('imp')).kill?.saveAtDawn).toMatchObject({ outcome: 'kill_succeeded', diedSeatId: id('mayor') });
    await dawn(db, g.gameId);
    expect(await dayView(db, g.gameId)).toMatchObject({ aliveCount: 9, diedLastNightSeatIds: [id('mayor')] });
    expect(await revealNext(db, raven)).toMatchObject({ kind: 'nothing' });
  });

  it('withdraws a pending Ravenkeeper prompt if the Monk saves the Mayor’s alternate target', async () => {
    const raven = await redirectToRavenkeeper();
    const prompt = (await openPrompt(db, raven))!;
    expect(prompt.title).toContain('You died tonight');

    await submit('monk', 'ravenkeeper');
    expect(await openPrompt(db, raven)).toBeNull();
    await expect(submitPrompt(db, raven, { promptId: prompt.promptId, targetSeatIds: [id('imp')] }))
      .rejects.toMatchObject({ code: 'PROMPT_CLOSED' });
    expect((await row('imp')).kill?.confirmed).toMatchObject({ outcome: 'blocked_by_monk', diedSeatId: null, redirectSeatId: raven.id });
    await dawn(db, g.gameId);
    expect(await dayView(db, g.gameId)).toMatchObject({ aliveCount: 10, diedLastNightSeatIds: [] });
    expect(await revealNext(db, raven)).toMatchObject({ kind: 'nothing' });
  });

  it('keeps the Ravenkeeper’s original answer and the kill lock when the Monk is poisoned', async () => {
    await submit('poisoner', 'monk');
    await submit('ravenkeeper', 'chef');
    await submit('imp', 'ravenkeeper');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('ravenkeeper'), newImpSeatId: null });
    await sendTrigger(db, g.gameId, id('ravenkeeper'));
    await submit('ravenkeeper', 'imp');
    await submit('monk', 'ravenkeeper');
    expect((await row('imp')).kill).toMatchObject({ locked: true, outOfDate: false, confirmed: { outcome: 'kill_succeeded' } });
    await dawn(db, g.gameId);
    expect(await dayView(db, g.gameId)).toMatchObject({ aliveCount: 9, diedLastNightSeatIds: [id('ravenkeeper')] });
    expect(await revealNext(db, g.seatOf('ravenkeeper'))).toEqual({ kind: 'info', text: 'P10 is the Imp.' });
  });

  it('allows a fresh Ravenkeeper choice if the Poisoner later cancels the Monk’s protection', async () => {
    const raven = g.seatOf('ravenkeeper');
    const kill = { outcome: 'kill_succeeded' as const, diedSeatId: raven.id, newImpSeatId: null };
    await submit('ravenkeeper', 'chef');
    await submit('imp', 'ravenkeeper');
    await confirmKill(db, g.gameId, kill);
    await sendTrigger(db, g.gameId, raven.id);
    await submit('ravenkeeper', 'imp');
    await submit('monk', 'ravenkeeper');
    await submit('poisoner', 'monk');
    expect((await row('imp')).kill).toMatchObject({ locked: false, outOfDate: true });
    await confirmKill(db, g.gameId, kill);
    await sendTrigger(db, g.gameId, raven.id);
    await submit('ravenkeeper', 'chef');
    await dawn(db, g.gameId);
    expect(await revealNext(db, raven)).toEqual({ kind: 'info', text: 'P6 is the Chef.' });
    expect(await revealNext(db, raven)).toBeNull();
    expect(await dayView(db, g.gameId)).toMatchObject({ aliveCount: 9, diedLastNightSeatIds: [raven.id] });
  });

  it('withdraws the triggered reading if the Storyteller restores a poisoned Monk’s protection', async () => {
    const raven = g.seatOf('ravenkeeper');
    await submit('poisoner', 'monk');
    await submit('monk', 'ravenkeeper');
    await submit('imp', 'ravenkeeper');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: raven.id, newImpSeatId: null });
    await sendTrigger(db, g.gameId, raven.id);
    await setPoisonOverride(db, g.gameId, id('monk'), false);
    expect((await row('imp')).kill?.confirmed).toMatchObject({ outcome: 'blocked_by_monk', diedSeatId: null });
    await dawn(db, g.gameId);
    expect(await revealNext(db, raven)).toMatchObject({ kind: 'nothing' });
    expect(await seatState('ravenkeeper')).toMatchObject({ is_alive: true });
  });

  it('can finish a night already saved with a locked Ravenkeeper kill and a later Monk choice', async () => {
    const raven = g.seatOf('ravenkeeper');
    await submit('monk', 'chef');
    await submit('ravenkeeper', 'chef');
    await submit('imp', 'ravenkeeper');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: raven.id, newImpSeatId: null });
    await sendTrigger(db, g.gameId, raven.id);
    await submit('ravenkeeper', 'imp');
    // The previous version saved the new choice but left the old death and answer in place.
    await db.query("update night_actions set target_1_id = $2 where game_id = $1 and phase = 'N2' and character_id_used = 'monk'",
      [g.gameId, raven.playerId]);
    expect((await nightView(db, g.gameId)).canDawn).toBe(true);
    await dawn(db, g.gameId);
    expect(await dayView(db, g.gameId)).toMatchObject({ aliveCount: 10, diedLastNightSeatIds: [] });
    expect(await revealNext(db, raven)).toMatchObject({ kind: 'nothing' });
  });

  it('a changed kill fully undoes the earlier one, including a starpass (Review Focus 4)', async () => {
    await submit('imp', 'chef');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    expect((await seatState('chef')).is_alive).toBe(false);
    await confirmKill(db, g.gameId, { outcome: 'blocked_by_monk', diedSeatId: null, newImpSeatId: null });
    expect(await seatState('chef')).toMatchObject({ is_alive: true, death_cause: null });
    expect(await count(`select 1 from deaths where game_id = $1`)).toBe(0);

  });

  it('records a starpass and undoes it when the kill changes', async () => {
    await submit('imp', 'imp');
    expect((await row('imp')).kill?.suggestion).toEqual({ outcome: 'kill_succeeded', diedSeatId: id('imp'), newImpSeatId: id('scarletwoman'), mayorTargeted: false });
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('imp'), newImpSeatId: id('scarletwoman') });
    expect(await seatState('imp')).toMatchObject({ is_alive: false, death_cause: 'starpass_self_kill' });
    expect(await seatState('scarletwoman')).toMatchObject({ is_alive: true, current_character_id: 'imp' });
    expect(await count(`select 1 from role_changes where game_id = $1 and cause = 'starpass'`)).toBe(1);
    expect((await row('imp')).kill?.confirmed).toEqual({ outcome: 'kill_succeeded', diedSeatId: id('imp'), newImpSeatId: id('scarletwoman') });

    await confirmKill(db, g.gameId, { outcome: 'poisoned_no_effect', diedSeatId: null, newImpSeatId: null });
    expect(await seatState('imp')).toMatchObject({ is_alive: true, current_character_id: 'imp' });
    expect(await seatState('scarletwoman')).toMatchObject({ current_character_id: 'scarletwoman' });
    expect(await count(`select 1 from role_changes where game_id = $1`)).toBe(0);
  });

  it('lets a working Mayor’s death land elsewhere', async () => {
    await submit('imp', 'mayor');
    expect((await row('imp')).kill?.suggestion?.mayorTargeted).toBe(true);
    await confirmKill(db, g.gameId, { outcome: 'mayor_redirect', diedSeatId: id('chef'), newImpSeatId: null });
    expect((await seatState('chef')).is_alive).toBe(false);
    expect((await seatState('mayor')).is_alive).toBe(true);
  });

  it('rechecks a Mayor redirect if protection changes after confirmation', async () => {
    await submit('imp', 'mayor');
    const redirect = { outcome: 'mayor_redirect' as const, diedSeatId: id('chef'), newImpSeatId: null };
    await confirmKill(db, g.gameId, redirect);
    await submit('monk', 'chef');
    expect((await row('imp')).kill?.outOfDate).toBe(true);
    await expect(dawn(db, g.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await confirmKill(db, g.gameId, redirect);
    expect((await row('imp')).kill?.confirmed).toMatchObject({ outcome: 'blocked_by_monk', redirectSeatId: id('chef') });
    await submit('poisoner', 'monk');
    expect((await row('imp')).kill?.outOfDate).toBe(true);
    await confirmKill(db, g.gameId, redirect);
    await dawn(db, g.gameId);
    expect((await seatState('chef')).is_alive).toBe(false);
    expect((await seatState('mayor')).is_alive).toBe(true);
  });

  it('requires a ruling on a submitted Imp choice before dawn', async () => {
    await submit('imp', 'chef');
    expect((await nightView(db, g.gameId)).canDawn).toBe(false);
    await expect(dawn(db, g.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    expect((await nightView(db, g.gameId)).canDawn).toBe(true);
    await dawn(db, g.gameId);
    expect((await seatState('chef')).is_alive).toBe(false);
  });

  it('resolves a Mayor redirect against the Soldier’s protection', async () => {
    await submit('imp', 'mayor');
    await confirmKill(db, g.gameId, { outcome: 'mayor_redirect', diedSeatId: id('soldier'), newImpSeatId: null });
    expect((await row('imp')).kill?.confirmed).toMatchObject({ outcome: 'blocked_by_soldier', diedSeatId: null, redirectSeatId: id('soldier') });
    expect(await count('select 1 from deaths where game_id = $1')).toBe(0);
    expect((await seatState('mayor')).is_alive).toBe(true);
    expect((await seatState('soldier')).is_alive).toBe(true);
  });

  it('honours a Monk’s protection on the redirected target, then lets the Storyteller change the decision', async () => {
    await submit('monk', 'ravenkeeper');
    await submit('imp', 'mayor');
    await confirmKill(db, g.gameId, { outcome: 'mayor_redirect', diedSeatId: id('ravenkeeper'), newImpSeatId: null });
    expect((await row('imp')).kill?.confirmed).toMatchObject({ outcome: 'blocked_by_monk', diedSeatId: null });
    expect((await row('ravenkeeper')).trigger?.state).toBe('not_triggered');
    await confirmKill(db, g.gameId, { outcome: 'mayor_redirect', diedSeatId: id('chef'), newImpSeatId: null });
    expect(await count('select 1 from deaths where game_id = $1')).toBe(1);
    expect((await seatState('chef')).is_alive).toBe(false);
  });

  it('allows a Mayor redirect to a player already dead at dusk without a second death', async () => {
    await submit('imp', 'chef');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    await dawn(db, g.gameId);
    await openNight(db, g.gameId);
    await submit('imp', 'mayor');
    await confirmKill(db, g.gameId, { outcome: 'mayor_redirect', diedSeatId: id('chef'), newImpSeatId: null });
    expect((await row('imp')).kill?.confirmed).toMatchObject({ outcome: 'recorded', diedSeatId: null });
    expect(await count('select 1 from deaths where game_id = $1')).toBe(1);
    expect((await seatState('mayor')).is_alive).toBe(true);
  });

  it('refuses kills that don’t match the outcome', async () => {
    expect((await errOf(confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null })))?.code).toBe('INVALID_STATE');
    await submit('imp', 'chef');
    const bad = [
      { outcome: 'kill_succeeded', diedSeatId: id('empath'), newImpSeatId: null },
      { outcome: 'blocked_by_monk', diedSeatId: id('chef'), newImpSeatId: null },
      { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: id('poisoner') },
      { outcome: 'mayor_redirect', diedSeatId: null, newImpSeatId: null },
    ] as const;
    for (const input of bad) expect((await errOf(confirmKill(db, g.gameId, input)))?.code).toBe('BAD_REQUEST');
  });

  it('a player already dead at dusk cannot be killed again, so the earlier death is never rewritten', async () => {
    await db.query(`update seats set is_alive = false, died_in_phase = 'D1', death_cause = 'execution' where id = $1`, [id('chef')]);
    await dawn(db, g.gameId);
    await openNight(db, g.gameId); // N3: the Chef was dead at dusk
    await submit('imp', 'chef');
    expect((await row('imp')).kill?.suggestion?.outcome).toBe('recorded');
    const e = await errOf(confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null }));
    expect(e?.code).toBe('BAD_REQUEST');
    await confirmKill(db, g.gameId, { outcome: 'recorded', diedSeatId: null, newImpSeatId: null });
    expect(await seatState('chef')).toMatchObject({ is_alive: false, death_cause: 'execution' });
  });

  it('a starpass must name a living Minion while one exists', async () => {
    await submit('imp', 'imp');
    const e = await errOf(confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('imp'), newImpSeatId: id('chef') }));
    expect(e?.code).toBe('BAD_REQUEST');
    const none = await errOf(confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('imp'), newImpSeatId: null }));
    expect(none?.code).toBe('BAD_REQUEST');
  });

  it('requires a healthy Scarlet Woman at five or more, but allows another Minion when she is poisoned', async () => {
    await submit('imp', 'imp');
    const pass = { outcome: 'kill_succeeded' as const, diedSeatId: id('imp'), newImpSeatId: id('poisoner') };
    await expect(confirmKill(db, g.gameId, pass)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect((await row('imp')).kill).toMatchObject({ starpassSeatIds: [id('scarletwoman')] });
    expect((await seatState('imp')).is_alive).toBe(true);
    await submit('poisoner', 'scarletwoman');
    expect((await row('imp')).kill).toMatchObject({ starpassSeatIds: [id('poisoner'), id('scarletwoman')] });
    await confirmKill(db, g.gameId, pass);
    await dawn(db, g.gameId);
    expect(await revealNext(db, g.seatOf('poisoner'))).toMatchObject({ kind: 'info', text: expect.stringContaining('You are now the Imp') });
    expect(await seatState('scarletwoman')).toMatchObject({ current_character_id: 'scarletwoman', is_alive: true });
  });

  it('prevents a protected Imp from dying or passing the role, even if the Monk chose later', async () => {
    await submit('imp', 'imp');
    const pass = { outcome: 'kill_succeeded' as const, diedSeatId: id('imp'), newImpSeatId: id('scarletwoman') };
    await confirmKill(db, g.gameId, pass);
    await submit('monk', 'imp');
    expect((await row('imp')).kill).toMatchObject({ suggestion: { outcome: 'blocked_by_monk' } });
    await expect(dawn(db, g.gameId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(confirmKill(db, g.gameId, pass)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await confirmKill(db, g.gameId, { outcome: 'blocked_by_monk', diedSeatId: null, newImpSeatId: null });
    await dawn(db, g.gameId);
    expect(await seatState('imp')).toMatchObject({ is_alive: true, current_character_id: 'imp' });
    expect(await seatState('scarletwoman')).toMatchObject({ current_character_id: 'scarletwoman' });
    expect(await count('select 1 from role_changes where game_id = $1')).toBe(0);
  });

  it('the Imp does not kill on the first night', async () => {
    const fresh = await startedGame(db, TEN);
    await openNight(db, fresh.gameId);
    expect((await errOf(confirmKill(db, fresh.gameId, { outcome: 'recorded', diedSeatId: null, newImpSeatId: null })))?.code).toBe('INVALID_STATE');
  });
});

describe('reopenPrompt', () => {
  it('reopens a submission so the player can choose again', async () => {
    await submit('monk', 'empath');
    await submit('chef', 'imp');
    await reopenPrompt(db, g.gameId, id('monk'), 'dusk');
    await reopenPrompt(db, g.gameId, id('chef'), 'dusk');
    expect(await count(`select 1 from night_actions where game_id = $1 and phase = 'N2'`)).toBe(0);
    expect(await count(`select 1 from suspicion_picks where game_id = $1 and phase = 'N2'`)).toBe(0);
    expect((await phoneView(db, g.seatOf('monk'))).screen).toBe('prompt_ready');
    expect((await errOf(reopenPrompt(db, g.gameId, id('empath'), 'dusk')))?.code).toBe('INVALID_STATE');
  });

  it('reopening the Imp undoes a confirmed kill, so a mis-tap can be fixed', async () => {
    await submit('imp', 'chef');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    await reopenPrompt(db, g.gameId, id('imp'), 'dusk');
    expect((await seatState('chef')).is_alive).toBe(true);
    expect(await count(`select 1 from deaths where game_id = $1`)).toBe(0);
    expect((await row('imp')).kill).toEqual({ suggestion: null, confirmed: null, locked: false });
    expect((await phoneView(db, g.seatOf('imp'))).screen).toBe('prompt_ready');
  });

  it('cannot reopen the Imp once the Ravenkeeper has been woken', async () => {
    await submit('imp', 'ravenkeeper');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('ravenkeeper'), newImpSeatId: null });
    await sendTrigger(db, g.gameId, id('ravenkeeper'));
    expect((await errOf(reopenPrompt(db, g.gameId, id('imp'), 'dusk')))?.code).toBe('KILL_LOCKED');
  });
});

describe('dawn after a kill', () => {
  it('records Monk protection and starts the day with the right alive count', async () => {
    await submit('monk', 'empath');
    await submit('imp', 'chef');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    await dawn(db, g.gameId);
    expect(await count(`select 1 from status_effects where game_id = $1 and phase = 'N2' and effect = 'protected'`)).toBe(1);
    const { rows: [d2] } = await db.query<{ alive_count_at_start: number }>(`select alive_count_at_start from phases where game_id = $1 and phase = 'D2'`, [g.gameId]);
    expect(d2.alive_count_at_start).toBe(9);
    const v = await nightView(db, g.gameId);
    expect(v).toMatchObject({ phase: 'D2', isNight: false, canDusk: true, canDawn: false, rows: [] });
  });
});

describe('info in the night view', () => {
  it('pre-fills the Washerwoman, shows what was sent, and tracks Minion info', async () => {
    const n1 = await startedGame(db, TEN);
    await openNight(db, n1.gameId);
    const rowFor = async (actingAs: string) =>
      (await nightView(db, n1.gameId)).rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.actingAs === actingAs)!;
    const ww = await rowFor('washerwoman');
    expect(ww.info).toMatchObject({ kind: 'washerwoman', sent: null, registrationPossible: false });
    expect(ww.info?.suggestion).toMatchObject({ type: 'two_players_one_character', characterId: 'monk' });
    await sendInfo(db, n1.gameId, n1.seatOf('washerwoman').id, { draft: ww.info!.suggestion! });
    expect((await rowFor('washerwoman')).info?.sent).toMatchObject({ truth: 'true', released: false });
    expect((await rowFor('poisoner')).info).toBeNull();

    const special = async () => (await nightView(db, n1.gameId)).rows.find(r => r.kind === 'special' && r.step === 'minion_info');
    // Shown on the role card at Start, so the step is already done.
    expect(await special()).toEqual({ kind: 'special', step: 'minion_info', sent: true });
  });

  it('shows the Ravenkeeper preset once saved', async () => {
    expect((await row('ravenkeeper')).raven).toEqual({ preset: null, registersGoodSeatId: null, registersEvilSeatId: null, answer: null });
    const preset = { default: 'imp', bySeat: { [id('imp')]: 'monk' } };
    await setRavenPreset(db, g.gameId, id('ravenkeeper'), preset);
    expect((await row('ravenkeeper')).raven?.preset).toEqual(preset);
    expect((await row('imp')).raven).toBeNull();
  });
});

describe('a death marked by hand tonight, then the kill box (Plan 10 review)', () => {
  const deathsOf = async (c: string) =>
    (await db.query<{ id: string; cause: string }>(
      `select d.id, d.cause::text as cause from deaths d join seats s on s.player_id = d.player_id and s.game_id = d.game_id
       where d.game_id = $1 and s.id = $2 order by d.cause`, [g.gameId, id(c)])).rows;

  it('refuses to kill the same player twice, and says how to put it right', async () => {
    await submit('imp', 'chef');
    await markDeath(db, g.gameId, id('chef'));
    const e = await errOf(confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null }));
    expect(e).toMatchObject({ code: 'BAD_REQUEST', message: 'That player is already marked dead. Undo that death first, then confirm the kill.' });
    expect((await deathsOf('chef')).map(d => d.cause)).toEqual(['other']);
    expect((await seatState('chef')).is_alive).toBe(false);
  });

  it('after the hand-marked death is undone, the kill goes through as one death', async () => {
    await submit('imp', 'chef');
    await markDeath(db, g.gameId, id('chef'));
    await undoDeath(db, g.gameId, (await deathsOf('chef'))[0].id);
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('chef'), newImpSeatId: null });
    expect((await deathsOf('chef')).map(d => d.cause)).toEqual(['demon_kill']);
  });

  it('refuses a Mayor bounce onto a player already marked dead', async () => {
    await submit('imp', 'mayor');
    await markDeath(db, g.gameId, id('chef'));
    const e = await errOf(confirmKill(db, g.gameId, { outcome: 'mayor_redirect', diedSeatId: id('chef'), newImpSeatId: null }));
    expect(e).toMatchObject({ code: 'BAD_REQUEST' });
    expect((await deathsOf('chef')).map(d => d.cause)).toEqual(['other']);
  });
});

describe('a player who died tonight, on the night list', () => {
  it('has no info box once the kill is confirmed, and gets it back if the kill is changed', async () => {
    await submit('imp', 'empath');
    expect(await row('empath')).toMatchObject({ diedTonight: false, info: { kind: 'empath' } });
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('empath'), newImpSeatId: null });
    expect(await row('empath')).toMatchObject({ diedTonight: true, info: null });
    await confirmKill(db, g.gameId, { outcome: 'blocked_by_monk', diedSeatId: null, newImpSeatId: null });
    expect(await row('empath')).toMatchObject({ diedTonight: false, info: { kind: 'empath' } });
  });
  it('a Ravenkeeper who died tonight keeps their answer box: dying is what wakes them', async () => {
    await submit('imp', 'ravenkeeper');
    await confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id('ravenkeeper'), newImpSeatId: null });
    const rk = await row('ravenkeeper');
    expect(rk.diedTonight).toBe(true);
    expect(rk.raven).not.toBeNull();
    expect(rk.trigger?.state).toBe('ready');
  });
});

// The rules: a poisoned player is poisoned only while a Poisoner is in play.
describe('poison ends when the Poisoner is gone', () => {
  const kill = (c: string) => confirmKill(db, g.gameId, { outcome: 'kill_succeeded', diedSeatId: id(c), newImpSeatId: null });
  const poisonedByDay = async () => (await dayView(db, g.gameId))!.impairedSeatIds;

  it('a player who acts after the Demon is no longer poisoned once the Demon kills the Poisoner', async () => {
    await submit('poisoner', 'empath');
    expect(await row('empath')).toMatchObject({ poisonedBy: 'poisoner', worked: false });
    await submit('imp', 'poisoner');
    await kill('poisoner');
    expect(await row('empath')).toMatchObject({ poisonedBy: null, worked: true });
  });

  it('a player who acted before the Demon was still poisoned when they acted', async () => {
    await submit('poisoner', 'monk');
    await submit('imp', 'poisoner');
    await kill('poisoner');
    expect(await row('monk')).toMatchObject({ poisonedBy: 'poisoner', worked: false });
  });

  it('the poison is back if the kill is changed and the Poisoner lives', async () => {
    await submit('poisoner', 'empath');
    await submit('imp', 'poisoner');
    await kill('poisoner');
    await confirmKill(db, g.gameId, { outcome: 'poisoned_no_effect', diedSeatId: null, newImpSeatId: null });
    expect(await row('empath')).toMatchObject({ poisonedBy: 'poisoner', worked: false });
  });

  it("the Storyteller's own poison call does not depend on the Poisoner", async () => {
    await setPoisonOverride(db, g.gameId, id('empath'), true);
    await submit('imp', 'poisoner');
    await kill('poisoner');
    expect(await row('empath')).toMatchObject({ poisonedBy: 'storyteller', worked: false });
  });

  it("the Spy's grimoire stops showing the poison once the Poisoner is dead", async () => {
    await submit('poisoner', 'empath');
    expect((await loadInfoContext(db, g.gameId, 'N2', id('chef'))).poisonedSeatIds).toEqual([id('empath')]);
    await submit('imp', 'poisoner');
    await kill('poisoner');
    expect((await loadInfoContext(db, g.gameId, 'N2', id('chef'))).poisonedSeatIds).toEqual([]);
  });

  it('by day the poison lasts only while the Poisoner is alive', async () => {
    await submit('poisoner', 'soldier');
    await dawn(db, g.gameId);
    expect(await poisonedByDay()).toEqual([id('soldier')]);
    const died = await db.query<{ id: string }>('select id from deaths where game_id = $1', [g.gameId]);
    expect(died.rows).toHaveLength(0);
    await markDeath(db, g.gameId, id('poisoner'));
    expect(await poisonedByDay()).toEqual([]);
    // Undoing the death puts the poison back.
    const { rows: [death] } = await db.query<{ id: string }>('select id from deaths where game_id = $1', [g.gameId]);
    await undoDeath(db, g.gameId, death.id);
    expect(await poisonedByDay()).toEqual([id('soldier')]);
  });

  it('by day the poison is gone after a night in which the Poisoner was killed', async () => {
    await submit('poisoner', 'soldier');
    await submit('imp', 'poisoner');
    await kill('poisoner');
    await dawn(db, g.gameId);
    expect(await poisonedByDay()).toEqual([]);
  });

  it('by day the poison is gone if the Poisoner has become the Imp', async () => {
    await submit('poisoner', 'soldier');
    await dawn(db, g.gameId);
    await db.query(`update seats set current_character_id = 'imp' where id = $1`, [id('poisoner')]);
    expect(await poisonedByDay()).toEqual([]);
  });

  it('records a Fortune Teller as not poisoned for a night the Poisoner died in', async () => {
    g = await startedGame(db, ['fortuneteller', 'empath', 'chef', 'washerwoman', 'soldier', 'poisoner', 'imp']);
    await openNight(db, g.gameId);
    await dawn(db, g.gameId);
    for (const s of g.seats) await revealNext(db, s);
    await openNight(db, g.gameId); // N2
    await submit('poisoner', 'fortuneteller');
    await submit('fortuneteller', 'chef', 'imp');
    await submit('imp', 'poisoner');
    await kill('poisoner');
    await dawn(db, g.gameId);
    const { rows: [ft] } = await db.query<{ was_poisoned: boolean; ability_worked: boolean }>(
      `select was_poisoned, ability_worked from night_actions where game_id = $1 and phase = 'N2' and player_id = $2`,
      [g.gameId, g.seatOf('fortuneteller').playerId]);
    expect(ft).toEqual({ was_poisoned: false, ability_worked: true });
  });
});
