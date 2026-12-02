import { computeStats, type StatGame, type StatSeat } from '@/lib/stats';

const games: StatGame[] = [
  { id: 'g1', scriptId: 'trouble-brewing', playerCount: 5, winningTeam: 'good', storytellerPlayerId: 'st' },
  { id: 'g2', scriptId: 'trouble-brewing', playerCount: 7, winningTeam: 'evil', storytellerPlayerId: 'st' },
  { id: 'g3', scriptId: 'trouble-brewing', playerCount: 5, winningTeam: 'good', storytellerPlayerId: 'ann' },
];
const seat = (gameId: string, playerId: string, startingCharacterId: string, finalAlignment: 'good' | 'evil'): StatSeat =>
  ({ gameId, playerId, startingCharacterId, finalAlignment });
const seats: StatSeat[] = [
  seat('g1', 'ann', 'chef', 'good'), seat('g1', 'ben', 'imp', 'evil'), seat('g1', 'cat', 'drunk', 'good'),
  seat('g2', 'ann', 'empath', 'good'), seat('g2', 'ben', 'imp', 'evil'), seat('g2', 'cat', 'poisoner', 'evil'),
  seat('g3', 'ben', 'chef', 'good'), seat('g3', 'cat', 'imp', 'evil'),
];

describe('computeStats', () => {
  const s = computeStats(games, seats);

  it('counts the totals', () => {
    expect(s.totals).toEqual({ games: 3, goodWins: 2, evilWins: 1 });
  });

  it('splits by player count and by script', () => {
    expect(s.byPlayerCount).toEqual([
      { playerCount: 5, games: 2, goodWins: 2, evilWins: 0 },
      { playerCount: 7, games: 1, goodWins: 0, evilWins: 1 },
    ]);
    expect(s.byScript).toEqual([{ scriptId: 'trouble-brewing', games: 3, goodWins: 2, evilWins: 1 }]);
  });

  it('counts each dealt role and whether that seat won', () => {
    expect(s.byCharacter).toEqual([
      { characterId: 'imp', games: 3, wins: 1 },
      { characterId: 'chef', games: 2, wins: 2 },
      { characterId: 'drunk', games: 1, wins: 1 },
      { characterId: 'empath', games: 1, wins: 0 },
      { characterId: 'poisoner', games: 1, wins: 1 },
    ]);
  });

  it('judges a player by the side they ended on', () => {
    const minionTurnedImp = computeStats(
      [{ id: 'g', scriptId: 'trouble-brewing', playerCount: 5, winningTeam: 'evil', storytellerPlayerId: null }],
      [seat('g', 'p', 'scarletwoman', 'evil')],
    );
    expect(minionTurnedImp.byCharacter).toEqual([{ characterId: 'scarletwoman', games: 1, wins: 1 }]);
  });

  it('counts each player’s games, wins by side, and games as Storyteller', () => {
    const byId = Object.fromEntries(s.byPlayer.map(p => [p.playerId, p]));
    expect(byId.ann).toEqual({ playerId: 'ann', games: 2, gamesAsGood: 2, winsAsGood: 1, gamesAsEvil: 0, winsAsEvil: 0, gamesAsStoryteller: 1 });
    expect(byId.cat).toEqual({ playerId: 'cat', games: 3, gamesAsGood: 1, winsAsGood: 1, gamesAsEvil: 2, winsAsEvil: 1, gamesAsStoryteller: 0 });
    expect(byId.st).toEqual({ playerId: 'st', games: 0, gamesAsGood: 0, winsAsGood: 0, gamesAsEvil: 0, winsAsEvil: 0, gamesAsStoryteller: 2 });
  });

  it('is all zeros with no games (Review Focus 5)', () => {
    expect(computeStats([], [])).toEqual({
      totals: { games: 0, goodWins: 0, evilWins: 0 }, byPlayerCount: [], byScript: [], byCharacter: [], byPlayer: [],
    });
  });
});
