/**
 * Group stats from finished games. Pure: the caller loads ended games only.
 * A seat won when the side it ended on is the winning team. A role is the character it was dealt.
 */

export interface StatGame {
  id: string;
  scriptId: string;
  playerCount: number;
  winningTeam: 'good' | 'evil';
  storytellerPlayerId: string | null;
}

export interface StatSeat {
  gameId: string;
  playerId: string;
  startingCharacterId: string;
  finalAlignment: 'good' | 'evil';
}

export interface WinCount { games: number; goodWins: number; evilWins: number }

export interface PlayerStats {
  playerId: string;
  games: number;
  gamesAsGood: number;
  winsAsGood: number;
  gamesAsEvil: number;
  winsAsEvil: number;
  gamesAsStoryteller: number;
}

export interface GroupStats {
  totals: WinCount;
  byPlayerCount: ({ playerCount: number } & WinCount)[];
  byScript: ({ scriptId: string } & WinCount)[];
  byCharacter: { characterId: string; games: number; wins: number }[];
  byPlayer: PlayerStats[];
}

const empty = (): WinCount => ({ games: 0, goodWins: 0, evilWins: 0 });
const add = (c: WinCount, team: 'good' | 'evil') => {
  c.games++;
  if (team === 'good') c.goodWins++;
  else c.evilWins++;
};

export function computeStats(games: StatGame[], seats: StatSeat[]): GroupStats {
  const totals = empty();
  const byCount = new Map<number, WinCount>();
  const byScript = new Map<string, WinCount>();
  const gameById = new Map(games.map(g => [g.id, g]));
  const players = new Map<string, PlayerStats>();
  const player = (playerId: string) => {
    let p = players.get(playerId);
    if (!p) {
      p = { playerId, games: 0, gamesAsGood: 0, winsAsGood: 0, gamesAsEvil: 0, winsAsEvil: 0, gamesAsStoryteller: 0 };
      players.set(playerId, p);
    }
    return p;
  };

  for (const g of games) {
    add(totals, g.winningTeam);
    if (!byCount.has(g.playerCount)) byCount.set(g.playerCount, empty());
    add(byCount.get(g.playerCount)!, g.winningTeam);
    if (!byScript.has(g.scriptId)) byScript.set(g.scriptId, empty());
    add(byScript.get(g.scriptId)!, g.winningTeam);
    if (g.storytellerPlayerId) player(g.storytellerPlayerId).gamesAsStoryteller++;
  }

  const byCharacter = new Map<string, { characterId: string; games: number; wins: number }>();
  for (const s of seats) {
    const g = gameById.get(s.gameId);
    if (!g) continue;
    const won = s.finalAlignment === g.winningTeam;
    const c = byCharacter.get(s.startingCharacterId) ?? { characterId: s.startingCharacterId, games: 0, wins: 0 };
    c.games++;
    if (won) c.wins++;
    byCharacter.set(s.startingCharacterId, c);

    const p = player(s.playerId);
    p.games++;
    if (s.finalAlignment === 'good') {
      p.gamesAsGood++;
      if (won) p.winsAsGood++;
    } else {
      p.gamesAsEvil++;
      if (won) p.winsAsEvil++;
    }
  }

  return {
    totals,
    byPlayerCount: [...byCount].sort(([a], [b]) => a - b).map(([playerCount, c]) => ({ playerCount, ...c })),
    byScript: [...byScript].sort(([a], [b]) => a.localeCompare(b)).map(([scriptId, c]) => ({ scriptId, ...c })),
    byCharacter: [...byCharacter.values()].sort((a, b) => b.games - a.games || a.characterId.localeCompare(b.characterId)),
    byPlayer: [...players.values()].sort((a, b) => b.games - a.games || b.gamesAsStoryteller - a.gamesAsStoryteller),
  };
}
