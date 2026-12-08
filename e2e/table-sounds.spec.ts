// The table screen's sounds: silent until someone turns them on there, then the night sound when
// night falls and the town bell when the day timer runs out. The browser's sound output is swapped
// for a recorder, so the test can see what was played (by how long each sound is).
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const NAMES = ['Ann', 'Bo', 'Cy', 'Di', 'Ed'];
const ROLES = ['mayor', 'chef', 'empath', 'poisoner', 'imp'];
const CHECK = 3.5, TOWN_BELL = 6.5, NIGHT = 4.5;

/** Stands in for the browser's sound output and notes the length of every sound started. */
function recordSounds() {
  const played: number[] = [];
  (window as unknown as { __played: number[] }).__played = played;
  class Buffer {
    length: number; sampleRate: number; duration: number; data: Float32Array;
    constructor(length: number, rate: number) { this.length = length; this.sampleRate = rate; this.duration = length / rate; this.data = new Float32Array(length); }
    getChannelData() { return this.data; }
  }
  class Context {
    sampleRate = 8000; state = 'running'; destination = {}; currentTime = 0;
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createBuffer(_channels: number, length: number, rate: number) { return new Buffer(length, rate); }
    createBufferSource() {
      const source = {
        buffer: null as Buffer | null,
        connect() {}, disconnect() {}, stop() {},
        start() { played.push(Math.round(source.buffer!.duration * 10) / 10); },
      };
      return source;
    }
  }
  (window as unknown as { AudioContext: unknown }).AudioContext = Context;
}
const played = (page: Page) => page.evaluate(() => (window as unknown as { __played: number[] }).__played);

test('the table screen is silent until its sounds are turned on, then marks nightfall and the end of the timer', async ({ browser }) => {
  const stContext = await browser.newContext();
  const st = stContext.request;
  const group = await (await st.post('/api/groups', { data: { name: `Sounds ${Date.now()}` } })).json();
  const game = await (await st.post('/api/games', { data: { groupCode: group.groupCode, playerCount: 5, storyteller: { newName: 'Storyteller' }, isPractice: true } })).json();
  const phones: BrowserContext[] = [];
  for (const name of NAMES) {
    const c = await browser.newContext();
    expect((await c.request.post('/api/join', { data: { roomCode: game.roomCode, player: { newName: name } } })).ok()).toBe(true);
    phones.push(c);
  }
  const view = await (await st.get(`/api/games/${game.gameId}/st`)).json();
  const seatIds: string[] = view.seats.map((s: { id: string }) => s.id);
  const stApi = async (path: string, body: unknown = {}) => expect((await st.post(`/api/games/${game.gameId}/st/${path}`, { data: body })).ok(), path).toBe(true);
  await stApi('setup', { assignments: seatIds.map((seatId, i) => ({ seatId, characterId: ROLES[i] })), bluffs: ['slayer', 'virgin', 'soldier'], drunkShownCharacterId: null, redHerringSeatId: null });

  const tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await tvContext.addInitScript(recordSounds);
  const tv = await tvContext.newPage();
  await tv.goto(`/table/${game.roomCode}`);
  const shows = (text: string | RegExp) => expect(tv.getByText(text, { exact: true }).first()).toBeVisible();
  /** The timer is ended only once the TV has shown it running, as the bell is for watching it run out. */
  const runTimerOut = async () => {
    await stApi('timer', { action: 'start', minutes: 1 });
    await shows(/^(1:00|0:[0-5]\d)$/);
    await stApi('timer', { action: 'end' });
    await shows("Time's up");
  };

  // Off to begin with: night falls and nothing plays.
  const off = tv.getByRole('button', { name: 'Turn sounds on', exact: true });
  await expect(off).toBeVisible();
  await stApi('start');
  await shows('Night 1');
  expect(await played(tv)).toEqual([]);

  // One press turns them on, with one strike of the bell to set the volume by.
  await off.click();
  const on = tv.getByRole('button', { name: 'Sounds on', exact: true });
  await expect(on).toBeVisible();
  await expect(on).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => played(tv)).toEqual([CHECK]);

  // Dawn is quiet; the timer running out rings the town bell, once. (The game starts in Night 1,
  // and the Storyteller's first Dusk opens it.)
  await stApi('dusk');
  await stApi('dawn');
  await shows('Day 1');
  await runTimerOut();
  await expect.poll(() => played(tv)).toEqual([CHECK, TOWN_BELL]);

  // Night falls: the low bell.
  await stApi('dusk');
  await shows('Night 2');
  await expect.poll(() => played(tv)).toEqual([CHECK, TOWN_BELL, NIGHT]);

  // Turned off again, it stays silent.
  await on.click();
  await expect(off).toBeVisible();
  await stApi('dawn');
  await shows('Day 2');
  await runTimerOut();
  await stApi('dusk');
  await shows('Night 3');
  await tv.waitForTimeout(1500);
  expect(await played(tv)).toEqual([CHECK, TOWN_BELL, NIGHT]);

  // A phone's own page has no sound switch at all.
  const phone = await phones[0].newPage();
  await phone.goto(`/play/${game.gameId}`);
  await expect(phone.getByText('Night 3').first()).toBeVisible();
  await expect(phone.getByRole('button', { name: /sounds/i })).toHaveCount(0);

  for (const c of [...phones, stContext, tvContext]) await c.close();
});
