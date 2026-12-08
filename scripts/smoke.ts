// End-to-end HTTP smoke test. Start `npm run dev` (no DATABASE_URL → in-memory DB), then:
//   npx tsx scripts/smoke.ts [baseUrl]
// Plays a 5-player game from the lobby through two nights, a dawn release, a day and the end, with one cookie jar per "phone".
import { charactersForScript } from '../src/lib/characters';

const base = process.argv[2] ?? 'http://localhost:3000';

class Phone {
  private cookies = new Map<string, string>();
  constructor(public name: string) {}
  async call(method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const eq = pair.indexOf('=');
      this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    const data = await res.json();
    if (res.headers.get('cache-control') !== 'no-store') throw new Error(`${path} is cacheable`);
    return { status: res.status, data };
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok - ${msg}`);
}

const names = charactersForScript('trouble-brewing').map(c => c.name.toLowerCase());
const leaksCharacter = (v: unknown) => names.some(n => JSON.stringify(v).toLowerCase().includes(n));

async function main() {
  const st = new Phone('ST');
  const group = await st.call('POST', '/api/groups', { name: 'Smoke Test Group' });
  assert(group.status === 201, 'group created');
  const game = await st.call('POST', '/api/games', { groupCode: group.data.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true });
  assert(game.status === 201, 'game created');
  const { gameId, roomCode } = game.data;
  // A game for 3 is allowed (as practice); 2 is not. This lobby is left behind, unused.
  const small = await st.call('POST', '/api/games', { groupCode: group.data.groupCode, playerCount: 3, storyteller: { newName: 'Small Game Storyteller' }, isPractice: false });
  assert(small.status === 201, 'a 3-player game can be made');
  const tooSmall = await st.call('POST', '/api/games', { groupCode: group.data.groupCode, playerCount: 2, storyteller: { newName: 'Nobody' }, isPractice: true });
  assert(tooSmall.status === 400, 'a 2-player game is refused');

  const outsider = new Phone('stranger');
  assert((await outsider.call('GET', `/api/games/${gameId}/st`)).status === 403, 'a stranger cannot open the grimoire');

  const phones = ['Anna', 'Ben', 'Cara', 'Dev', 'Eli'].map(n => new Phone(n));
  for (const p of phones) {
    const r = await p.call('POST', '/api/join', { roomCode: roomCode.toLowerCase(), player: { newName: p.name } });
    assert(r.status === 200, `${p.name} joined`);
  }
  const dup = await new Phone('Anna2').call('POST', '/api/join', { roomCode, player: { newName: 'anna' } });
  assert(dup.status === 409 && dup.data.error === 'NAME_TAKEN', 'duplicate name refused');
  const suggestions = await new Phone('x').call('GET', `/api/rooms/${roomCode}/players?q=anna`);
  const partial = await new Phone('x').call('GET', `/api/rooms/${roomCode}/players?q=an`);
  const everyone = await new Phone('x').call('GET', `/api/rooms/${roomCode}/players?q=`);
  const room = await new Phone('y').call('GET', `/api/rooms/${roomCode}`);
  assert(room.status === 200 && !JSON.stringify(room.data).includes(group.data.groupCode), 'room lookup does not reveal the group code');
  const resumed = await phones[0].call('POST', '/api/join', { roomCode, player: { newName: 'Anna' } });
  assert(resumed.status === 409, 'typing an existing name as new is still refused');
  assert(suggestions.data.players.length === 1 && suggestions.data.players[0].displayName === 'Anna', 'a name typed in full is found');
  assert(partial.data.players.length === 0 && everyone.data.players.length === 0, "the room code does not list the group's names");

  for (const p of phones) {
    const me = await p.call('GET', `/api/games/${gameId}/me`);
    assert(me.data.screen === 'lobby', `${p.name} sees the lobby`);
  }

  const view = await st.call('GET', `/api/games/${gameId}/st`);
  const seatIds = view.data.seats.map((s: { id: string }) => s.id);
  assert((await st.call('POST', `/api/games/${gameId}/st/seats`, { seatIds: [...seatIds].reverse() })).status === 200, 'seats reordered');
  const draw = await st.call('POST', `/api/games/${gameId}/st/draw`);
  assert(draw.data.assignments.length === 5, 'draw suggested 5 characters');

  const bad = await st.call('POST', `/api/games/${gameId}/st/setup`, { assignments: draw.data.assignments.slice(0, 4), bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null });
  assert(bad.status === 409 && bad.data.error === 'INVALID_SETUP', 'invalid setup refused with reasons');

  const assignments = seatIds.map((seatId: string, i: number) => ({ seatId, characterId: ['chef', 'empath', 'monk', 'poisoner', 'imp'][i] }));
  assert((await st.call('POST', `/api/games/${gameId}/st/setup`, { assignments, bluffs: [], drunkShownCharacterId: null, redHerringSeatId: null })).status === 200, 'setup saved');
  assert((await st.call('POST', `/api/games/${gameId}/st/start`)).status === 200, 'game started');

  // The table screen is public: anyone with the room code, no cookie, and never a character.
  const tv = new Phone('TV');
  const table = await tv.call('GET', `/api/rooms/${roomCode}/table`);
  assert(table.status === 200 && table.data.seats.length === 5, 'the table screen shows the 5 seats');
  const drawn = ['chef', 'empath', 'monk', 'poisoner', 'imp'];
  assert(!drawn.some(id => JSON.stringify(table.data).toLowerCase().includes(id)) && !leaksCharacter(table.data), 'the table screen carries no character');
  assert((await st.call('POST', `/api/games/${gameId}/st/timer`, { action: 'start', minutes: 1 })).status === 409, 'the day timer cannot start at night');

  for (const p of phones) {
    const me = await p.call('GET', `/api/games/${gameId}/me`);
    assert(me.data.screen === 'reveal_ready' && !leaksCharacter(me.data), `${p.name} sees Tap to reveal, with no role in the response`);
    const first = await p.call('POST', `/api/games/${gameId}/reveal`);
    assert(first.data.card?.characterName, `${p.name} reveals their role once`);
    const second = await p.call('POST', `/api/games/${gameId}/reveal`);
    assert(second.data.card === null, `${p.name} cannot reveal it again`);
    const after = await p.call('GET', `/api/games/${gameId}/me`);
    assert(after.data.screen === 'waiting' && !leaksCharacter(after.data), `${p.name} is back to the shared waiting screen`);
  }

  const annaId = suggestions.data.players.find((p: { displayName: string }) => p.displayName === 'Anna').id;
  const back = await phones[0].call('POST', '/api/join', { roomCode, player: { playerId: annaId } });
  assert(back.status === 200, 'a phone that already holds its seat can rejoin mid-game');
  const laptop = new Phone('ST laptop');
  assert((await laptop.call('POST', `/api/games/${gameId}/st/claim`, { stCode: 'wrong' })).status === 403, 'a wrong Storyteller link is refused');
  assert((await laptop.call('POST', `/api/games/${gameId}/st/claim`, { stCode: game.data.stCode })).status === 200, 'the Storyteller link opens the grimoire on a second device');
  assert((await laptop.call('GET', `/api/games/${gameId}/st`)).status === 200, 'second device sees the grimoire');
  const late = await new Phone('Late').call('POST', '/api/join', { roomCode, player: { newName: 'Late' } });
  assert(late.status === 404 || late.data.error === 'GAME_NOT_IN_LOBBY', 'joining after the start is refused');

  // ------------------------------------------------------------ night 1
  assert((await st.call('POST', `/api/games/${gameId}/st/dusk`)).status === 200, 'Dusk sends the night prompts');
  assert((await st.call('POST', `/api/games/${gameId}/st/dusk`)).status === 409, 'Dusk cannot be sent twice');
  type Prompt = { promptId: string; count: number; allowSelf: boolean; title: string; header: string | null; players: { seatId: string; displayName: string; alive: boolean; isYou: boolean }[] };
  const seatOfPhone = new Map<Phone, string>();
  const promptFor = async (p: Phone) => {
    const r = await p.call('GET', `/api/games/${gameId}/prompt`);
    const prompt = r.data.prompt as Prompt;
    assert(prompt && !leaksCharacter({ ...prompt, title: '', header: '' }), `${p.name}'s prompt carries no character beyond its own words`);
    seatOfPhone.set(p, prompt.players.find(x => x.isYou)!.seatId);
    return prompt;
  };
  const choose = (prompt: Prompt) => prompt.players.filter(x => prompt.allowSelf || !x.isYou).map(x => x.seatId).slice(0, prompt.count);
  for (const p of phones) {
    const me = await p.call('GET', `/api/games/${gameId}/me`);
    assert(me.data.screen === 'prompt_ready' && typeof me.data.channelKey === 'string' && !leaksCharacter(me.data), `${p.name} sees the shared card, nothing more`);
    const prompt = await promptFor(p);
    if (p === phones[0]) {
      const three = await p.call('POST', `/api/games/${gameId}/prompt`, { promptId: prompt.promptId, targetSeatIds: prompt.players.slice(0, 3).map(x => x.seatId) });
      assert(three.status === 400 && three.data.error === 'INVALID_TARGETS', 'too many targets are refused as INVALID_TARGETS');
    }
    const sent = await p.call('POST', `/api/games/${gameId}/prompt`, { promptId: prompt.promptId, targetSeatIds: choose(prompt) });
    assert(sent.status === 200 && JSON.stringify(sent.data) === '{"ok":true}', `${p.name} submits and nothing is echoed`);
    const again = await p.call('POST', `/api/games/${gameId}/prompt`, { promptId: prompt.promptId, targetSeatIds: choose(prompt) });
    assert(again.status === 409 && again.data.error === 'PROMPT_CLOSED', `${p.name} cannot submit twice`);
    assert((await p.call('GET', `/api/games/${gameId}/me`)).data.screen === 'waiting', `${p.name} is back to the shared waiting screen`);
  }
  const n1 = await st.call('GET', `/api/games/${gameId}/st`);
  assert(n1.data.night.progress.submitted === 5, 'the Storyteller sees all 5 choices arrive');
  const chefRow = n1.data.night.rows.find((r: { actingAs?: string }) => r.actingAs === 'chef');
  assert(chefRow.info?.suggestion?.type === 'number', 'the Chef’s true number is pre-filled');
  const sentInfo = await st.call('POST', `/api/games/${gameId}/st/info`, { seatId: chefRow.seatId, draft: chefRow.info.suggestion });
  assert(sentInfo.status === 200, 'the Storyteller sends the Chef their info');
  for (const p of phones) {
    assert((await p.call('GET', `/api/games/${gameId}/me`)).data.screen === 'waiting', `${p.name}'s phone shows nothing before dawn`);
  }
  assert((await st.call('POST', `/api/games/${gameId}/st/dawn`)).status === 200, 'Dawn ends night 1');
  assert((await st.call('POST', `/api/games/${gameId}/st/timer`, { action: 'start', minutes: 1 })).status === 200, 'the Storyteller starts the day timer');
  const timed = await tv.call('GET', `/api/rooms/${roomCode}/table`);
  assert(typeof timed.data.timer?.endsAt === 'string' && Date.parse(timed.data.timer.endsAt) > Date.parse(timed.data.now), 'the table screen shows when the timer ends');
  assert((await st.call('POST', `/api/games/${gameId}/st/timer`, { action: 'clear' })).status === 200, 'the Storyteller hides the timer');
  assert((await tv.call('GET', `/api/rooms/${roomCode}/table`)).data.timer === null, 'the timer is gone from the table screen');
  for (const p of phones) {
    assert((await p.call('GET', `/api/games/${gameId}/me`)).data.screen === 'reveal_ready', `${p.name}'s phone lights up at dawn`);
    const card = (await p.call('POST', `/api/games/${gameId}/reveal`)).data.card;
    const isChef = seatOfPhone.get(p) === chefRow.seatId;
    // The Empath's info wasn't sent by hand: Dawn sends its pre-filled answer.
    const isEmpath = seatOfPhone.get(p) === n1.data.night.rows.find((r: { actingAs?: string }) => r.actingAs === 'empath').seatId;
    const expected = isChef ? 'their info' : isEmpath ? 'their pre-filled info' : '"Nothing new"';
    assert(
      isChef ? card.kind === 'info' && /pairs? of evil players/.test(card.text)
        : isEmpath ? card.kind === 'info' && /of your living neighbours/.test(card.text) : card.kind === 'nothing',
      `${p.name} gets ${expected} at dawn`);
    assert((await p.call('POST', `/api/games/${gameId}/reveal`)).data.card === null, `${p.name}'s dawn card is gone after one look`);
  }

  // ------------------------------------------------------------ night 2
  assert((await st.call('POST', `/api/games/${gameId}/st/dusk`)).status === 200, 'Dusk starts night 2');
  const grim = (await st.call('GET', `/api/games/${gameId}/st`)).data;
  assert(grim.night.phase === 'N2', 'the game is on night 2');
  const seatWith = (c: string) => grim.seats.find((s: { currentCharacterId: string }) => s.currentCharacterId === c).id as string;
  const phoneWith = (c: string) => phones.find(p => seatOfPhone.get(p) === seatWith(c))!;
  const imp = phoneWith('imp');
  const impPrompt = await promptFor(imp);
  assert(impPrompt.title === 'Choose a player to kill', 'the Imp gets the kill prompt');
  await imp.call('POST', `/api/games/${gameId}/prompt`, { promptId: impPrompt.promptId, targetSeatIds: [seatWith('empath')] });
  const impRow = (await st.call('GET', `/api/games/${gameId}/st`)).data.night.rows.find((r: { actingAs?: string }) => r.actingAs === 'imp');
  assert(impRow.kill.suggestion.outcome === 'kill_succeeded' && impRow.kill.suggestion.diedSeatId === seatWith('empath'), 'the kill is pre-filled');
  const confirmed = await st.call('POST', `/api/games/${gameId}/st/kill`, { outcome: 'kill_succeeded', diedSeatId: seatWith('empath'), newImpSeatId: null });
  assert(confirmed.status === 200, 'the Storyteller confirms the kill');
  const chefView = await promptFor(phoneWith('chef'));
  assert(chefView.players.find(x => x.seatId === seatWith('empath'))?.alive === true, 'other phones still see the victim alive until dawn');
  assert((await phoneWith('empath').call('GET', `/api/games/${gameId}/me`)).data.screen === 'prompt_ready', 'the victim’s phone gives nothing away');
  assert((await st.call('POST', `/api/games/${gameId}/st/dawn`)).status === 200, 'Dawn ends night 2');
  const day2 = (await st.call('GET', `/api/games/${gameId}/st`)).data;
  assert(day2.night.phase === 'D2' && day2.seats.find((s: { id: string }) => s.id === seatWith('empath')).isAlive === false, 'day 2 begins with the Empath dead');

  // ------------------------------------------------------------ day 2 and the end
  const nominated = await st.call('POST', `/api/games/${gameId}/st/nominate`, { nominatorSeatId: seatWith('chef'), nomineeSeatId: seatWith('imp') });
  assert(nominated.status === 200 && nominated.data.nominationId, 'the Storyteller logs a nomination');
  const dayView = (await st.call('GET', `/api/games/${gameId}/st`)).data.day;
  assert(dayView.aliveCount === 4 && dayView.threshold === 2, 'four alive, so two votes are needed');
  await st.call('POST', `/api/games/${gameId}/st/votes`, { nominationId: nominated.data.nominationId, count: 3 });
  const onBlock = (await st.call('GET', `/api/games/${gameId}/st`)).data.day.nominations[0];
  assert(onBlock.onTheBlock === true, 'three votes put the Imp on the block');
  assert((await st.call('POST', `/api/games/${gameId}/st/execute`, { nominationId: onBlock.id, scarletWomanTakesOver: false })).status === 200, 'the Imp is executed');
  const impLife = (await phoneWith('imp').call('GET', `/api/games/${gameId}/me`)).data.life;
  assert(impLife?.dead === true && impLife.ghostVoteUsed === false, 'the executed player’s phone shows they are dead, ghost vote ready');
  const suggestion = (await st.call('GET', `/api/games/${gameId}/st`)).data.end.suggestion;
  assert(suggestion?.team === 'good' && suggestion.reason === 'demon_executed', 'the app suggests good wins: the Demon was executed');
  assert((await st.call('POST', `/api/games/${gameId}/st/end`, { winningTeam: 'good', winReason: 'demon_executed', notes: 'smoke' })).status === 200, 'the Storyteller ends the game');
  for (const p of phones) {
    const me = (await p.call('GET', `/api/games/${gameId}/me`)).data;
    assert(me.screen === 'ended' && me.winningTeam === 'good' && !leaksCharacter(me), `${p.name}'s phone shows "Good wins" and nothing else`);
  }
  assert((await st.call('POST', `/api/games/${gameId}/st/dusk`)).status === 409, 'nothing more can happen after the end');

  // ------------------------------------------------------------ stats, merge, export
  const code = group.data.groupCode;
  const withPractice = await outsider.call('GET', `/api/groups/${code}/stats?practice=1`);
  assert(withPractice.status === 200 && withPractice.data.totals.games === 1 && withPractice.data.totals.goodWins === 1, 'stats count the finished practice game when asked');
  assert((await outsider.call('GET', `/api/groups/${code}/stats`)).data.totals.games === 0, 'practice games stay out of stats by default');
  assert(withPractice.data.isAdmin === false, 'a stranger is not the group admin');
  const merge = await outsider.call('POST', `/api/groups/${code}/merge`, { fromPlayerId: annaId, keepPlayerId: annaId });
  assert(merge.status === 403, 'merging players needs the admin code');
  const zip = await fetch(`${base}/api/groups/${code}/export`);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  assert(zip.status === 200 && zip.headers.get('content-type') === 'application/zip' && bytes[0] === 0x50 && bytes[1] === 0x4b, 'the CSV export downloads as a zip');
  assert(zip.headers.get('cache-control') === 'no-store', 'the export is never cached');
  console.log('\nSMOKE PASSED');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
