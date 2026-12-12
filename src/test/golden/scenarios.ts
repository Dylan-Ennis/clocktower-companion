// Seven complete Trouble Brewing games (G5 twice), played through the server functions the way
// the app and its tests play them. Every choice is explicit, so a game plays out the same each run.
import type { Db } from '@/server/db';
import { addNomination, execute, recordSlayerShot, recordVirgin, setVotes } from '@/server/day';
import { endGame } from '@/server/endGame';
import { createGame, joinGame, listSeats } from '@/server/games';
import { createGroup } from '@/server/groups';
import { dawn, openNight } from '@/server/night';
import { sendInfo, setRavenPreset } from '@/server/nightInfo';
import { openPrompt, submitPrompt } from '@/server/nightPhone';
import { confirmKill, sendTrigger, setPoisonOverride } from '@/server/nightSt';
import { startedGame, type StartedGame } from '@/server/nightTestKit';
import { revealNext } from '@/server/phone';
import { saveSetup, startGame } from '@/server/setup';
import { charactersForScript } from '@/lib/characters';
import type { InfoDraft } from '@/lib/rules/info';
import type { WinReason } from '@/lib/rules/day';

/** A game being played: ask for a seat by its character. */
class Play {
  constructor(readonly db: Db, readonly g: StartedGame) {}
  id = (c: string) => this.g.seatOf(c).id;

  /** A player answers their prompt on their phone. */
  async choose(who: string, ...targets: string[]) {
    const seat = this.g.seatOf(who);
    const p = (await openPrompt(this.db, seat))!;
    await submitPrompt(this.db, seat, { promptId: p.promptId, targetSeatIds: targets.map(this.id) });
  }

  info(who: string, draft: InfoDraft, countsAsTrue = false) {
    return sendInfo(this.db, this.g.gameId, this.id(who), countsAsTrue ? { draft, countsAsTrue } : { draft });
  }

  kill(outcome: 'kill_succeeded' | 'blocked_by_monk' | 'blocked_by_soldier' | 'mayor_redirect' | 'poisoned_no_effect' | 'recorded', died: string | null, newImp: string | null = null) {
    return confirmKill(this.db, this.g.gameId, { outcome, diedSeatId: died ? this.id(died) : null, newImpSeatId: newImp ? this.id(newImp) : null });
  }

  /** Dawn, then every phone shows its dawn card. */
  async dawn() {
    await dawn(this.db, this.g.gameId);
    for (const s of this.g.seats) await revealNext(this.db, s);
  }

  night() { return openNight(this.db, this.g.gameId); }

  async alive() {
    const { rows: [r] } = await this.db.query<{ n: number }>('select count(*)::int as n from seats where game_id = $1 and is_alive', [this.g.gameId]);
    return r.n;
  }

  /** A nomination with every living player voting yes. Returns the nomination id. */
  async nominate(by: string, of: string, votes?: number) {
    const { nominationId } = await addNomination(this.db, this.g.gameId, this.id(by), this.id(of));
    await setVotes(this.db, this.g.gameId, nominationId, { count: votes ?? await this.alive() });
    return nominationId;
  }

  async executeOn(by: string, of: string, scarletWomanTakesOver = false) {
    await execute(this.db, this.g.gameId, await this.nominate(by, of), { scarletWomanTakesOver });
  }

  end(winningTeam: 'good' | 'evil', winReason: WinReason) {
    return endGame(this.db, this.g.gameId, { winningTeam, winReason, notes: null });
  }
}

const play = async (db: Db, characters: string[], opts: Parameters<typeof startedGame>[2] = {}) => new Play(db, await startedGame(db, characters, opts));

/** Like startedGame, but the red herring is the seat of a named character (for a Drunk who thinks they are the Fortune Teller). */
async function playWithHerring(db: Db, characters: string[], drunkShown: string, herring: string): Promise<Play> {
  const { groupId } = await createGroup(db, 'Night group');
  const g = await createGame(db, { groupId, scriptId: 'trouble-brewing', playerCount: characters.length, storyteller: { newName: 'ST' }, isPractice: true });
  for (let i = 0; i < characters.length; i++) await joinGame(db, { roomCode: g.roomCode, player: { newName: `P${i + 1}` } });
  const seats = await listSeats(db, g.gameId);
  const bluffs = charactersForScript('trouble-brewing')
    .filter(c => c.team === 'townsfolk' && !characters.includes(c.id) && c.id !== drunkShown).slice(0, 3).map(c => c.id);
  await saveSetup(db, g.gameId, {
    assignments: characters.map((characterId, i) => ({ seatId: seats[i].id, characterId })),
    drunkShownCharacterId: drunkShown, bluffs, redHerringSeatId: seats[characters.indexOf(herring)].id,
  });
  await startGame(db, g.gameId);
  const started = await listSeats(db, g.gameId);
  for (const s of started) await revealNext(db, s);
  return new Play(db, {
    gameId: g.gameId, groupId, roomCode: g.roomCode, seats: started,
    seatOf: id => {
      const i = characters.indexOf(id);
      if (i < 0) throw new Error(`${id} is not in this game`);
      return started[i];
    },
  });
}

/** G1 (8 players): the Poisoner poisons the Empath, the Monk protects, the Imp kills, a Slayer misses, the Imp is executed. Good wins. */
export async function G1(db: Db): Promise<string> {
  const p = await play(db, ['empath', 'monk', 'washerwoman', 'slayer', 'chef', 'saint', 'poisoner', 'imp']);
  await p.night();
  await p.choose('poisoner', 'empath');
  await p.info('empath', { type: 'number', number: 0 }); // poisoned: the Empath gets a wrong number
  await p.info('washerwoman', { type: 'two_players_one_character', playerSeatIds: [p.id('chef'), p.id('saint')], characterId: 'chef' });
  await p.info('chef', { type: 'number', number: 0 });
  await p.dawn();
  await recordSlayerShot(db, p.g.gameId, { shooterSeatId: p.id('slayer'), targetSeatId: p.id('washerwoman'), hit: false, scarletWomanTakesOver: false });
  await p.night();
  await p.choose('monk', 'empath');
  await p.choose('poisoner', 'chef');
  await p.choose('imp', 'empath');
  await p.kill('blocked_by_monk', null);
  await p.info('empath', { type: 'number', number: 1 });
  await p.dawn();
  await p.night();
  await p.choose('monk', 'washerwoman');
  await p.choose('poisoner', 'saint');
  await p.choose('imp', 'washerwoman'); // the Monk's pick: blocked
  await p.kill('blocked_by_monk', null);
  await p.dawn();
  await p.night();
  await p.choose('poisoner', 'monk');
  await p.choose('imp', 'chef');
  await p.kill('kill_succeeded', 'chef');
  await p.dawn();
  await p.executeOn('empath', 'imp');
  await p.end('good', 'demon_executed');
  return p.g.gameId;
}

/** G2 (9 players): the Imp kills itself and the Scarlet Woman becomes the Imp; later the new Imp is executed. Good wins. */
export async function G2(db: Db): Promise<string> {
  const p = await play(db, ['washerwoman', 'chef', 'empath', 'monk', 'soldier', 'saint', 'recluse', 'scarletwoman', 'imp']);
  await p.night();
  await p.dawn();
  await p.night();
  await p.choose('imp', 'imp');
  await p.kill('kill_succeeded', 'imp', 'scarletwoman');
  await p.dawn();
  await p.nominate('chef', 'monk', 3); // not enough votes: nobody goes on the block
  await p.night();
  await p.choose('scarletwoman', 'empath'); // the new Imp sits in the Scarlet Woman's seat
  await p.kill('kill_succeeded', 'empath');
  await p.dawn();
  await p.executeOn('chef', 'scarletwoman');
  await p.end('good', 'demon_executed');
  return p.g.gameId;
}

/** G3 (7 players): the Virgin executes a Townsfolk nominator at once; the Saint is executed later. Evil wins. */
export async function G3(db: Db): Promise<string> {
  const p = await play(db, ['washerwoman', 'virgin', 'chef', 'saint', 'recluse', 'baron', 'imp']);
  await p.night();
  await p.dawn();
  const n = (await addNomination(db, p.g.gameId, p.id('washerwoman'), p.id('virgin'))).nominationId;
  await recordVirgin(db, p.g.gameId, n, true);
  await p.night();
  await p.choose('imp', 'chef');
  await p.kill('kill_succeeded', 'chef');
  await p.dawn();
  await p.executeOn('virgin', 'saint');
  await p.end('evil', 'saint_executed');
  return p.g.gameId;
}

/** G4 (7 players): the Imp targets the Mayor and the ST redirects; with three left and no execution, good wins. */
export async function G4(db: Db): Promise<string> {
  const p = await play(db, ['mayor', 'washerwoman', 'chef', 'empath', 'monk', 'poisoner', 'imp']);
  await p.night();
  await p.dawn();
  await p.executeOn('chef', 'washerwoman');
  await p.night();
  await p.choose('imp', 'mayor');
  await p.kill('mayor_redirect', 'monk');
  await p.dawn();
  await p.executeOn('empath', 'chef');
  await p.night();
  await p.choose('imp', 'empath');
  await p.kill('kill_succeeded', 'empath');
  await p.dawn();
  await p.end('good', 'mayor_win'); // mayor, poisoner and imp left; nobody is executed on this day
  return p.g.gameId;
}

/** G5 (8 players): the Drunk thinks they are the Fortune Teller (a red herring in play); the Ravenkeeper is killed and given a preset answer. Good wins. */
export async function G5(db: Db): Promise<string> {
  const p = await playWithHerring(db, ['drunk', 'ravenkeeper', 'washerwoman', 'chef', 'soldier', 'poisoner', 'imp', 'empath'], 'fortuneteller', 'chef');
  await p.night();
  await p.choose('drunk', 'chef', 'soldier'); // the Drunk's own Fortune Teller reading, red herring included
  await p.info('drunk', { type: 'number', number: 1 });
  await p.dawn();
  await p.night();
  await p.choose('imp', 'ravenkeeper');
  await p.kill('kill_succeeded', 'ravenkeeper');
  await setRavenPreset(db, p.g.gameId, p.id('ravenkeeper'), { default: 'imp', bySeat: { [p.id('empath')]: 'chef' } });
  await sendTrigger(db, p.g.gameId, p.id('ravenkeeper'));
  await p.choose('ravenkeeper', 'poisoner'); // the dusk decoy comes first
  await p.choose('ravenkeeper', 'empath');
  await p.dawn();
  await p.executeOn('empath', 'imp');
  await p.end('good', 'demon_executed');
  return p.g.gameId;
}

/** G5b: the same game with the Drunk as the Monk, poisoned by a Storyteller override. */
export async function G5b(db: Db): Promise<string> {
  const p = await play(db, ['drunk', 'ravenkeeper', 'washerwoman', 'chef', 'soldier', 'poisoner', 'imp', 'empath'], { drunkShown: 'monk' });
  await p.night();
  await p.dawn();
  await p.night();
  await setPoisonOverride(db, p.g.gameId, p.id('drunk'), true);
  await p.choose('drunk', 'ravenkeeper'); // the Drunk-as-Monk protects: nothing happens
  await p.choose('imp', 'ravenkeeper');
  await p.kill('kill_succeeded', 'ravenkeeper');
  await setRavenPreset(db, p.g.gameId, p.id('ravenkeeper'), { default: 'correct', bySeat: {} });
  await sendTrigger(db, p.g.gameId, p.id('ravenkeeper'));
  await p.choose('ravenkeeper', 'poisoner');
  await p.choose('ravenkeeper', 'imp');
  await p.dawn();
  await p.executeOn('empath', 'imp');
  await p.end('good', 'demon_executed');
  return p.g.gameId;
}

/** G6 (8 players): the Spy sees the grimoire; the Recluse registers as the Demon for the Fortune Teller. Good wins. */
export async function G6(db: Db): Promise<string> {
  const p = await play(db, ['fortuneteller', 'empath', 'chef', 'washerwoman', 'monk', 'recluse', 'spy', 'imp']);
  await p.night();
  await p.choose('fortuneteller', 'recluse', 'chef');
  await p.info('fortuneteller', { type: 'number', number: 1 }, true); // the Recluse registers as the Demon
  await p.info('spy', { type: 'grimoire' });
  await p.dawn();
  await p.night();
  await p.choose('fortuneteller', 'recluse', 'empath');
  await p.choose('imp', 'monk');
  await p.kill('kill_succeeded', 'monk');
  await p.info('spy', { type: 'grimoire' });
  await p.dawn();
  await p.executeOn('chef', 'imp');
  await p.end('good', 'demon_executed');
  return p.g.gameId;
}

/** G7 (5 players): the Demon kills down to two. Evil wins. */
export async function G7(db: Db): Promise<string> {
  const p = await play(db, ['washerwoman', 'chef', 'empath', 'poisoner', 'imp']);
  await p.night();
  await p.dawn();
  await p.night();
  await p.choose('imp', 'chef');
  await p.kill('kill_succeeded', 'chef');
  await p.dawn();
  await p.executeOn('empath', 'washerwoman');
  await p.night();
  await p.choose('imp', 'empath');
  await p.kill('kill_succeeded', 'empath');
  await p.dawn();
  await p.end('evil', 'final_two_by_kill');
  return p.g.gameId;
}
