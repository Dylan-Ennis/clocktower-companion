// Test helper: a started game with the given characters, every role already revealed.
import { charactersForScript, getCharacter } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import type { Db } from '@/server/db';
import type { InfoDraft } from '@/lib/rules/info';
import { createGame, joinGame, listSeats, type SeatRow } from '@/server/games';
import { createGroup } from '@/server/groups';
import { revealNext } from '@/server/phone';
import { saveSetup, startGame } from '@/server/setup';

export interface StartedGame {
  gameId: string;
  groupId: string;
  roomCode: string;
  /** Seats in seat order; seat i holds characters[i]. Player names are P1, P2, … */
  seats: SeatRow[];
  /** The seat holding a character (the Drunk is found as 'drunk'). */
  seatOf: (characterId: string) => SeatRow;
}

export async function startedGame(
  db: Db, characters: string[],
  opts: {
    /** Who the Drunk or the Lunatic is shown to be. */
    drunkShown?: string; revealRoles?: boolean; groupId?: string; isPractice?: boolean; names?: string[]; playMode?: 'in_person' | 'online';
    /** Default 'trouble-brewing'. */
    scriptId?: string;
    customRoleIds?: string[];
    /** The Storyteller's own fake Demon info per seat (the Lunatic's), from the seats in seat order. */
    fakeDemonInfo?: (seats: SeatRow[]) => Record<string, InfoDraft>;
  } = {},
): Promise<StartedGame & { stCode: string; seatTokens: ReadonlyMap<string, string> }> {
  const groupId = opts.groupId ?? (await createGroup(db, 'Night group')).groupId;
  // Names already in the group (a second game) are reused as returning players.
  const { rows: known } = await db.query<{ id: string; display_name: string }>('select id, display_name from players where group_id = $1', [groupId]);
  const st = known.find(k => k.display_name === 'ST');
  const scriptId = opts.scriptId ?? 'trouble-brewing';
  const g = await createGame(db, {
    groupId, scriptId, playerCount: characters.length, customRoleIds: opts.customRoleIds,
    storyteller: st ? { playerId: st.id } : { newName: 'ST' }, isPractice: opts.isPractice ?? true, playMode: opts.playMode,
  });
  const seatTokens = new Map<string, string>();
  for (let i = 0; i < characters.length; i++) {
    const name = opts.names?.[i] ?? `P${i + 1}`;
    const existing = known.find(k => k.display_name === name);
    const { seatId, seatToken } = await joinGame(db, { roomCode: g.roomCode, player: existing ? { playerId: existing.id } : { newName: name } });
    seatTokens.set(seatId, seatToken);
  }
  const before = await listSeats(db, g.gameId);
  // Who a player is shown to be when their character believes it is another: the Drunk the Monk, the Lunatic a Demon not in play.
  const shownTeam = characters.map(id => moduleFor(id).showsAs).find(t => t !== undefined);
  const roster = charactersForScript(scriptId, opts.customRoleIds);
  const notInPlay = roster.find(c => c.team === shownTeam && !characters.includes(c.id));
  const drunkShown = shownTeam ? (opts.drunkShown ?? (shownTeam === 'townsfolk' ? 'monk' : notInPlay!.id)) : null;
  const bluffs = roster
    .filter(c => c.team === 'townsfolk' && !characters.includes(c.id) && c.id !== drunkShown)
    .slice(0, 3)
    .map(c => c.id);
  const redHerringIndex = characters.findIndex(id => getCharacter(id).defaultAlignment === 'good');
  await saveSetup(db, g.gameId, {
    assignments: characters.map((characterId, i) => ({ seatId: before[i].id, characterId })),
    drunkShownCharacterId: drunkShown,
    bluffs,
    redHerringSeatId: characters.includes('fortuneteller') ? before[redHerringIndex].id : null,
  });
  await startGame(db, g.gameId, opts.fakeDemonInfo ? { fakeDemonInfo: opts.fakeDemonInfo(before) } : {});
  const seats = await listSeats(db, g.gameId);
  if (opts.revealRoles !== false) for (const s of seats) await revealNext(db, s);
  return {
    gameId: g.gameId,
    groupId,
    roomCode: g.roomCode,
    stCode: g.stCode,
    seatTokens,
    seats,
    seatOf: id => {
      const i = characters.indexOf(id);
      if (i < 0) throw new Error(`${id} is not in this game`);
      return seats[i];
    },
  };
}
