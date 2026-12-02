import { createTestDb } from '@/server/testDb';
import { createGroup } from '@/server/groups';
import { createGame, joinGame, listSeats } from '@/server/games';
import { saveSetup, startGame } from '@/server/setup';
import { revealNext } from '@/server/phone';
import { stView } from '@/server/stView';

describe('stView', () => {
  it('shows the ST every seat with characters and who has revealed', async () => {
    const db = await createTestDb();
    const { groupId } = await createGroup(db, 'G');
    const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: 5, storyteller: { newName: 'ST' }, isPractice: true });
    for (const n of ['A', 'B', 'C', 'D', 'E']) await joinGame(db, { roomCode: g.roomCode, player: { newName: n } });
    const seats = await listSeats(db, g.gameId);

    const lobby = await stView(db, g.gameId);
    expect(lobby.game).toMatchObject({ roomCode: g.roomCode, status: 'lobby', playerCount: 5, isPractice: true, scriptId: 'trouble-brewing' });
    expect(lobby.seats.map(s => s.displayName)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(lobby.setup).toBeNull();
    expect(lobby.characters).toHaveLength(22);

    await saveSetup(db, g.gameId, {
      assignments: ['chef', 'empath', 'monk', 'poisoner', 'imp'].map((characterId, i) => ({ seatId: seats[i].id, characterId })),
      drunkShownCharacterId: null, bluffs: [], redHerringSeatId: null,
    });
    await startGame(db, g.gameId);
    await revealNext(db, seats[0]);
    const live = await stView(db, g.gameId);
    expect(live.seats[0]).toMatchObject({ currentCharacterId: 'chef', alignment: 'good', revealedRole: true });
    expect(live.seats[1]).toMatchObject({ currentCharacterId: 'empath', revealedRole: false });
    expect(live.setup).toMatchObject({ bluffs: [null, null, null], baronInPlay: false });
  });
});
