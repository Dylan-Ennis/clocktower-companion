// Plan 7: deferred setup, seat and day fixes (M7, M8, M11, M24, M25, M26, M27, M30).
import { createTestDb } from '@/server/testDb';
import { validateSetup } from '@/lib/rules/validateSetup';
import { addNomination, dayView, execute, markDeath, recordSlayerShot, setVotes, undoSlayerShot } from '@/server/day';
import { toDay1 } from '@/server/dayTestKit';
import { winSuggestion } from '@/server/endGame';
import { createGame, joinGame, listSeats, releaseSeat, removeLobbySeat } from '@/server/games';
import { createGroup } from '@/server/groups';
import { openNight } from '@/server/night';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { startedGame } from '@/server/nightTestKit';
import { createPlayer } from '@/server/players';
import type { Db } from '@/server/db';

let db: Db;
beforeEach(async () => { db = await createTestDb(); });
const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => e);

describe('M7: bluffs in small games', () => {
  const five = (bluffs: string[]) => validateSetup('trouble-brewing', 5, {
    assignments: ['chef', 'empath', 'monk', 'poisoner', 'imp'].map((characterId, i) => ({ seatId: `s${i}`, characterId })),
    drunkShownCharacterId: null, bluffs, redHerringSeatId: null,
  });
  it('accepts none, or up to three different ones', () => {
    expect(five([])).toEqual([]);
    expect(five(['mayor', 'saint'])).toEqual([]);
  });
  it('refuses repeats and more than three', () => {
    expect(five(['mayor', 'mayor'])).toContain('Demon bluffs must be different, at most 3');
    expect(five(['mayor', 'saint', 'soldier', 'virgin'])).toContain('Demon bluffs must be different, at most 3');
  });
});

describe('M8: removing a mistaken lobby join', () => {
  it('removes the seat, renumbers the rest, and forgets a brand-new name', async () => {
    const { groupId } = await createGroup(db, 'G');
    const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'ST' }, isPractice: false });
    for (const n of ['Ann', 'Typo', 'Cy']) await joinGame(db, { roomCode: g.roomCode, player: { newName: n } });
    const typo = (await listSeats(db, g.gameId)).find(s => s.displayName === 'Typo')!;
    await removeLobbySeat(db, g.gameId, typo.id);
    const seats = await listSeats(db, g.gameId);
    expect(seats.map(s => [s.seatNumber, s.displayName])).toEqual([[1, 'Ann'], [2, 'Cy']]);
    expect((await db.query('select 1 from players where display_name = $1', ['Typo'])).rows).toHaveLength(0);
  });
  it('keeps a returning player’s name, and refuses once the game has started', async () => {
    const played = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp']);
    expect((await errOf(removeLobbySeat(db, played.gameId, played.seats[0].id)))?.code).toBe('INVALID_STATE');
    const g = await createGame(db, { groupId: played.groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'ST2' }, isPractice: false });
    await joinGame(db, { roomCode: g.roomCode, player: { playerId: played.seats[0].playerId } });
    const [seat] = await listSeats(db, g.gameId);
    await removeLobbySeat(db, g.gameId, seat.id);
    expect((await db.query('select 1 from players where id = $1', [played.seats[0].playerId])).rows).toHaveLength(1);
  });
});

describe('M11: a released seat’s old token (Review Focus 3)', () => {
  it('cannot submit, even when the release lands after the phone was identified', async () => {
    const g = await startedGame(db, ['chef', 'empath', 'monk', 'poisoner', 'imp']);
    await openNight(db, g.gameId);
    const stale = g.seats[0];
    const p = (await openPrompt(db, stale))!;
    await releaseSeat(db, g.gameId, stale.id);
    const e = await errOf(submitPrompt(db, stale, { promptId: p.promptId, targetSeatIds: [g.seats[1].id] }));
    expect(e?.code).toBe('FORBIDDEN');
    expect((await db.query('select 1 from suspicion_picks')).rows).toHaveLength(0);
  });
});

describe('the day', () => {
  it('M24: marking the Demon dead by day can hand over to the Scarlet Woman', async () => {
    const g = await toDay1(db);
    await markDeath(db, g.gameId, g.seatOf('imp').id, { scarletWomanTakesOver: true });
    const { rows } = await db.query<{ c: string }>('select current_character_id as c from seats where id = $1', [g.seatOf('scarletwoman').id]);
    expect(rows[0].c).toBe('imp');
  });

  it('M25: the block stays put after the execution', async () => {
    const g = await toDay1(db);
    const a = (await addNomination(db, g.gameId, g.seatOf('chef').id, g.seatOf('mayor').id)).nominationId;
    await setVotes(db, g.gameId, a, { count: 6 });
    await execute(db, g.gameId, a, { scarletWomanTakesOver: false });
    const b = (await addNomination(db, g.gameId, g.seatOf('empath').id, g.seatOf('saint').id)).nominationId;
    await setVotes(db, g.gameId, b, { count: 9 });
    const noms = (await dayView(db, g.gameId))!.nominations;
    expect(noms.find(n => n.id === b)?.onTheBlock).toBe(false);
    expect(noms.find(n => n.id === a)?.onTheBlock).toBe(true);
  });

  it('M26: a shot can be undone, and nobody shoots twice', async () => {
    const g = await toDay1(db);
    await recordSlayerShot(db, g.gameId, { shooterSeatId: g.seatOf('mayor').id, targetSeatId: g.seatOf('chef').id, hit: false, scarletWomanTakesOver: false });
    const [shot] = (await dayView(db, g.gameId))!.shotsToday;
    expect(shot).toMatchObject({ shooterSeatId: g.seatOf('mayor').id, targetSeatId: g.seatOf('chef').id, hit: false });
    expect((await errOf(recordSlayerShot(db, g.gameId, { shooterSeatId: g.seatOf('mayor').id, targetSeatId: g.seatOf('imp').id, hit: false, scarletWomanTakesOver: false })))?.code).toBe('BAD_REQUEST');
    await undoSlayerShot(db, g.gameId, shot.abilityId);
    expect((await dayView(db, g.gameId))!.shotsToday).toEqual([]);

    await recordSlayerShot(db, g.gameId, { shooterSeatId: g.seatOf('slayer').id, targetSeatId: g.seatOf('imp').id, hit: true, scarletWomanTakesOver: false });
    const [hit] = (await dayView(db, g.gameId))!.shotsToday;
    await undoSlayerShot(db, g.gameId, hit.abilityId);
    const { rows } = await db.query<{ is_alive: boolean }>('select is_alive from seats where id = $1', [g.seatOf('imp').id]);
    expect(rows[0].is_alive).toBe(true);
  });

  it('M27: two Demon deaths in one day: the later one decides the reason', async () => {
    const g = await toDay1(db);
    const a = (await addNomination(db, g.gameId, g.seatOf('chef').id, g.seatOf('imp').id)).nominationId;
    await setVotes(db, g.gameId, a, { count: 6 });
    await execute(db, g.gameId, a, { scarletWomanTakesOver: true });
    await recordSlayerShot(db, g.gameId, { shooterSeatId: g.seatOf('slayer').id, targetSeatId: g.seatOf('scarletwoman').id, hit: true, scarletWomanTakesOver: false });
    expect((await winSuggestion(db, g.gameId)).win).toEqual({ team: 'good', reason: 'demon_killed_by_slayer' });
  });
});

describe('M30: a join racing a merge', () => {
  it('gives a plain message instead of a crash', async () => {
    const { groupId } = await createGroup(db, 'G');
    const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'ST' }, isPractice: false });
    const mike = (await createPlayer(db, groupId, 'Mike')).id;
    // The merge removes Mike between the lookup and the seat being written.
    const racing: Db = {
      query: db.query,
      transaction: fn => db.transaction(tx => fn({
        ...tx,
        query: async (sql: string, params?: unknown[]) => {
          if (sql.trim().startsWith('insert into seats')) await tx.query('delete from players where id = $1', [mike]);
          return tx.query(sql, params);
        },
      } as Db)),
    };
    const e = await errOf(joinGame(racing, { roomCode: g.roomCode, player: { playerId: mike } }));
    expect(e).toMatchObject({ code: 'PLAYER_GONE', message: 'That name was just changed. Pick your name again.' });
  });
});


describe('Plan 7 review fixes', () => {
  it('undoing a Slayer shot on the new Imp keeps the Scarlet Woman’s takeover (Important 1)', async () => {
    const g = await toDay1(db);
    const a = (await addNomination(db, g.gameId, g.seatOf('chef').id, g.seatOf('imp').id)).nominationId;
    await setVotes(db, g.gameId, a, { count: 6 });
    await execute(db, g.gameId, a, { scarletWomanTakesOver: true });
    await recordSlayerShot(db, g.gameId, { shooterSeatId: g.seatOf('slayer').id, targetSeatId: g.seatOf('scarletwoman').id, hit: true, scarletWomanTakesOver: false });
    const [shot] = (await dayView(db, g.gameId))!.shotsToday;
    await undoSlayerShot(db, g.gameId, shot.abilityId);
    const { rows } = await db.query<{ c: string; is_alive: boolean }>('select current_character_id as c, is_alive from seats where id = $1', [g.seatOf('scarletwoman').id]);
    expect(rows[0]).toEqual({ c: 'imp', is_alive: true });
    expect((await winSuggestion(db, g.gameId)).win).toBeNull();
  });

  it('a name that no longer exists gets its own error (review Minor 2)', async () => {
    const { groupId } = await createGroup(db, 'G');
    const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'ST' }, isPractice: false });
    const e = await errOf(joinGame(db, { roomCode: g.roomCode, player: { playerId: '00000000-0000-4000-8000-000000000000' } }));
    expect(e?.code).toBe('PLAYER_GONE');
  });

  it('removing a seat during setup sends the game back to the lobby and clears the red herring (review Minor 10)', async () => {
    const { groupId } = await createGroup(db, 'G');
    const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'ST' }, isPractice: false });
    for (const n of ['A', 'B', 'C', 'D', 'E']) await joinGame(db, { roomCode: g.roomCode, player: { newName: n } });
    const seats = await listSeats(db, g.gameId);
    const { saveSetup } = await import('@/server/setup');
    await saveSetup(db, g.gameId, {
      assignments: ['fortuneteller', 'empath', 'monk', 'poisoner', 'imp'].map((characterId, i) => ({ seatId: seats[i].id, characterId })),
      drunkShownCharacterId: null, bluffs: [], redHerringSeatId: seats[1].id,
    });
    await removeLobbySeat(db, g.gameId, seats[1].id);
    const { rows: [game] } = await db.query<{ status: string }>('select status from games where id = $1', [g.gameId]);
    expect(game.status).toBe('lobby');
    const { rows: [setup] } = await db.query<{ red_herring_player_id: string | null }>('select red_herring_player_id from game_setup where game_id = $1', [g.gameId]);
    expect(setup.red_herring_player_id).toBeNull();
  });
});
