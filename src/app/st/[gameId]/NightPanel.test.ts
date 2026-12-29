import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConfirmProvider } from '@/components/ui/Confirm';
import { DayPanel } from './DayPanel';
import { dawnQuestion } from './dawnQuestion';
import { NightPanel } from './NightPanel';
import type { NightRowCharacter, NightView, StView } from './types';

// The night panel rendered once on the server (no browser, so nothing is clicked).
const NAMES: Record<string, string> = { s1: 'Ann', s2: 'Bo', s3: 'Cy', s4: 'Di' };
const CHARACTERS = { ravenkeeper: 'Ravenkeeper', eviltwin: 'Evil Twin', gossip: 'Gossip', tealady: 'Tea Lady', fool: 'Fool', po: 'Po', pukka: 'Pukka', poisoner: 'Poisoner', tinker: 'Tinker', goon: 'Goon' };
type Step = NonNullable<NightRowCharacter['step']>;
const result = (more: Partial<Step['prefill']> = {}): Step['prefill'] => ({ outcome: 'kill_succeeded', deaths: [], effects: [], revivals: [], roleChanges: [], infoFor: [], ...more });
const step = (more: Partial<Step> = {}): Step => ({ prefill: result(), choices: [], confirmed: null, outOfDate: false, survivors: [], ...more });
const row = (more: Partial<NightRowCharacter> = {}): NightRowCharacter => ({
  kind: 'character', seatId: 's4', characterId: 'po', actingAs: 'po', isDrunk: false, hints: [], poisonedBy: null, poisonOverride: null, worked: true,
  realPrompt: true, submission: { targetSeatIds: ['s1', 's2', 's3'], at: '' }, kill: null, step: null, trigger: null, diedTonight: false, info: null, raven: null, toldAtDawn: [], ...more,
});
const nightOf = (...rows: NightRowCharacter[]): NightView => ({
  phase: 'N3', isNight: true, promptsOpen: true, canDusk: false, canDawn: true,
  progress: { submitted: 4, total: 4, waitingOnSeatIds: [] }, held: [], rows, impairedSeatIds: [],
});
const renderNight = (night: NightView, extra: Partial<StView> = {}) => {
  const view = {
    game: { id: 'g', playMode: 'in_person' }, night, seats: Object.entries(NAMES).map(([id, displayName]) => ({ id, displayName })),
    characters: Object.entries(CHARACTERS).map(([id, name]) => ({ id, name, team: 'demon' })),
    ...extra,
  } as unknown as StView;
  return renderToStaticMarkup(createElement(ConfirmProvider, null, createElement(NightPanel, { view, act: async () => undefined })));
};
const html = (r: NightRowCharacter) => renderNight(nightOf(r));
const die = (...seatIds: string[]) => seatIds.map(seatId => ({ seatId, cause: 'demon_kill' as const }));

it('shows the Mayor as the victim at dawn when an old Ravenkeeper redirect has been invalidated', () => {
  const kill = { outcome: 'kill_succeeded' as const, diedSeatId: 's1', newImpSeatId: null };
  const woken = row({
    seatId: 's2', actingAs: 'ravenkeeper', characterId: 'ravenkeeper', realPrompt: false, submission: null,
    trigger: { state: 'sent', submission: null },
  });
  const out = renderNight(nightOf(row({
    actingAs: 'imp', characterId: 'imp', submission: { targetSeatIds: ['s1'], at: '' },
    kill: {
      suggestion: { ...kill, mayorTargeted: false },
      confirmed: { outcome: 'mayor_redirect', diedSeatId: 's2', newImpSeatId: null },
      locked: true, outOfDate: true, saveAtDawn: kill,
    },
  }), woken));
  expect(out).toContain('Dawn will record Ann as the victim');
  expect(out).toContain('keep Bo alive');
  expect(out).toContain('cancel their Ravenkeeper reading');
});

it('offers a private reading after a Demon attack instead of saying that the Sage learns nothing', () => {
  const sage = row({ actingAs: 'sage', characterId: 'sage', realPrompt: false, submission: null, diedTonight: true, demonDeathReading: true });
  const output = renderNight(nightOf(sage), { storytellerRulings: { notes: {}, executedSeatIds: [], latestReplies: {} } });
  expect(output).toContain('Send two names privately');
  expect(output).toContain('Message Di privately');
  expect(output).not.toContain('get no information');
});

it('shows a borrowed ability as a completed choice and protects its original submission', () => {
  const output = html(row({
    actingAs: 'philosopher', characterId: 'philosopher', gainedAbility: 'dreamer',
    submission: { targetSeatIds: [], characterId: 'dreamer', at: '' },
    step: step({ confirmed: result({ outcome: 'recorded' }), automatic: true }),
  }));
  expect(output).toContain('gains the dreamer ability');
  expect(output).not.toContain('Nothing happens.');
  expect(output).not.toContain('Reopen');
});

it('marks a player made drunk by another ability even while their own prompt stays open', () => {
  const output = html(row({
    characterId: 'dreamer', actingAs: 'dreamer', drunkAtTurn: true, worked: false, submission: null,
  }));
  expect(output).toContain('Impaired by drunkenness');
  expect(output).toContain('Waiting for their choice');
});

it('shows a committed role change as a Storyteller confirmation and keeps the choice locked', () => {
  const output = html(row({
    characterId: 'pithag', actingAs: 'pithag', step: step({ locked: true, confirmed: result({ outcome: 'recorded' }) }),
  }));
  expect(output).toContain('Confirmed');
  expect(output).not.toContain('Resolved automatically');
  expect(output).not.toContain('Reopen');
  expect(output).not.toContain('>Change<');
});

it('only shows the Dusk instruction and button when another night can start', () => {
  const day = { ...nightOf(), phase: 'D2', isNight: false, promptsOpen: false, canDawn: false };
  const ordinaryDay = renderNight({ ...day, canDusk: true });
  expect(ordinaryDay).toContain('start the night.');
  expect(ordinaryDay).toContain('Dusk: send prompts');

  const extraDay = renderNight(day);
  expect(extraDay).not.toContain('start the night.');
  expect(extraDay).not.toContain('Dusk: send prompts');
});

describe('the poison control', () => {
  it('says "Auto: poisoned" for poison from any character, not for the Storyteller’s own call', () => {
    for (const poisonedBy of ['poisoner', 'pukka']) expect(html(row({ poisonedBy }))).toContain('Auto: poisoned');
    for (const poisonedBy of [null, 'storyteller']) expect(html(row({ poisonedBy }))).not.toContain('Auto: poisoned');
  });
});

describe('a step box for several kills', () => {
  it('names each player an ability saved', () => {
    const prefill = result({ deaths: die('s3'), blockedBy: 'tealady' });
    const out = html(row({ step: step({ prefill, survivors: [{ seatId: 's1', savedBy: 'tealady' }, { seatId: 's2', savedBy: 'fool' }] }) }));
    expect(out).toContain('Ann survives: the Tea Lady’s ability stops the kill.');
    expect(out).toContain('Bo survives: the Fool’s ability stops the kill.');
    expect(out).toContain('Cy dies.');
  });

  it('says why the rest survive when the Demon stopped partway, also once confirmed', () => {
    const survivors = [{ seatId: 's1', savedBy: null }, { seatId: 's2', savedBy: null }];
    const said = 'The Po died, or is now drunk or poisoned, before the rest: Ann and Bo survive.';
    expect(html(row({ step: step({ prefill: result({ deaths: die('s4') }), survivors }) }))).toContain(said);
    expect(html(row({ step: step({ prefill: result({ deaths: die('s4') }), confirmed: result({ deaths: die('s4') }), survivors }) }))).toContain(said);
  });

  it('someone the Storyteller must pick to die: nobody is filled in, and it cannot be confirmed until they have said', () => {
    const death = (seatId: string) => ({ seatId, cause: 'ability' as const, sourceCharacterId: 'gossip', sourceSeatId: 's3' });
    const pick = { kind: 'pick_victim' as const, victims: ['s1', 's2'].map(s => ({ death: death(s), effects: [] })) };
    const gossip = { seatId: 's3', characterId: 'gossip', actingAs: 'gossip', realPrompt: false, submission: null };
    const out = html(row({ ...gossip, step: step({ prefill: result({ outcome: 'recorded' }), choices: [pick] }) }));
    expect(out).toContain('The Gossip’s ability kills someone tonight: you say who.');
    expect(out).toMatch(/Who dies\?<\/option><option value="s1">Ann<\/option><option value="s2">Bo<\/option><option value="nobody">Nobody dies</);
    expect(out).toMatch(/<button[^>]* disabled=""[^>]*>Confirm</);
    const ill = html(row({ ...gossip, worked: false, step: step({ prefill: result({ outcome: 'recorded' }) }) }));
    expect(ill).toContain('The Gossip is poisoned or drunk: nothing happens.');
    expect(ill).not.toMatch(/<button[^>]* disabled=""[^>]*>Confirm</);
  });

  it('choosing the Goon: the chooser’s ability fails, and the Goon only changes sides', () => {
    const roleChanges = [{ seatId: 's1', toCharacterId: 'goon', toAlignment: 'evil' as const, alignmentOnly: true as const }];
    const out = html(row({ worked: false, step: step({ prefill: result({ outcome: 'poisoned_no_effect', roleChanges, effects: [{ seatId: 's4', effect: 'drunk', endsPhase: 'D3' }] }) }) }));
    expect(out).toContain('The Po is poisoned or drunk: the ability fails.');
    expect(out).toContain('Ann, the Goon, is now evil. They learn it at dawn.');
    expect(out).toMatch(/Di is drunk[^.]* until dusk\./);
    expect(out).not.toContain('becomes the Goon');
  });

  it('says what someone learns at dawn from the step, and who learns whom the Lunatic chose', () => {
    const tells = (draft: Step['prefill']['infoFor'][number]['draft']) => html(row({ step: step({ prefill: result({ outcome: 'recorded', infoFor: [{ seatId: 's2', draft }] }) }) }));
    expect(tells({ type: 'players', playerSeatIds: ['s1'], characterId: 'fool' })).toContain('Bo learns at dawn that Ann is the Fool.');
    expect(tells({ type: 'players', playerSeatIds: ['s1', 's3'] })).toContain('Bo learns these names at dawn: Ann and Cy.');
    expect(html(row({ toldAtDawn: ['s2'] }))).toContain('Bo learns this choice at dawn.');
    expect(html(row())).not.toContain('at dawn');
  });

  it('a choice still open is said to be, next to a step that does not wait for it', () => {
    const out = html(row({ actingAs: 'pukka', submission: null, step: step({ prefill: result({ deaths: die('s1') }) }) }));
    expect(out).toContain('Waiting for their choice…');
    expect(out).toContain('Ann dies.');
  });
});

describe('a player whose own ability can kill them at any moment', () => {
  const seats = (tinker: object) => [
    { id: 's1', displayName: 'Ann', isAlive: true, currentCharacterId: 'gossip', drunkShownCharacterId: null },
    { id: 's2', displayName: 'Bo', isAlive: true, currentCharacterId: 'tinker', drunkShownCharacterId: null, diesAnytime: true, ...tinker },
  ];
  const base = { game: { id: 'g', playMode: 'in_person', status: 'in_progress', now: new Date().toISOString(), timer: null }, characters: Object.entries(CHARACTERS).map(([id, name]) => ({ id, name, team: 'outsider' })) };
  const render = (panel: typeof NightPanel | typeof DayPanel, more: object) => {
    const view = { ...base, ...more } as unknown as StView;
    return renderToStaticMarkup(createElement(ConfirmProvider, null, createElement(panel as typeof DayPanel, { view, act: async () => undefined, offsetMs: 0 })));
  };
  const tinker = row({ seatId: 's2', characterId: 'tinker', actingAs: 'tinker', realPrompt: false, submission: null });
  const day = { phase: 'D2', playMode: 'in_person', loggingLevel: 'light', aliveCount: 2, threshold: 1, nominations: [], exiles: [], diedLastNightSeatIds: [], deathsToday: [], shotsToday: [], executionDone: false, impairedSeatIds: [], slayerUsedSeatIds: [] };
  const count = (out: string) => out.split('Bo dies').length - 1;

  it('has a button for it, once: on their row by night, on a line of its own when they have none, and by day', () => {
    expect(count(render(NightPanel, { seats: seats({}), night: nightOf(tinker) }))).toBe(1);
    expect(count(render(NightPanel, { seats: seats({}), night: nightOf() }))).toBe(1);
    expect(count(render(DayPanel, { seats: seats({}), day }))).toBe(1);
  });

  it('has none once they are dead', () => {
    expect(count(render(NightPanel, { seats: seats({ isAlive: false }), night: nightOf(tinker) }))).toBe(0);
    expect(count(render(DayPanel, { seats: seats({ isAlive: false }), day }))).toBe(0);
  });

  it('by day the list of deaths says how', () => {
    expect(render(DayPanel, { seats: seats({ isAlive: false }), day: { ...day, deathsToday: [{ deathId: 'd', seatId: 's2', cause: 'ability' }] } }))
      .toContain('died by their own ability');
  });
});

describe('the question at dawn', () => {
  it('warns about a death prompt that has not been sent or answered yet', () => {
    const r = row({ diedTonight: true, realPrompt: false, submission: null, trigger: { state: 'ready', submission: null } });
    expect(ask(r)).toContain('Di still needs their prompt');
    expect(ask({ ...r, trigger: { state: 'sent', submission: null } })).toContain('waiting for Di');
    expect(ask({ ...r, trigger: { state: 'submitted', submission: r.submission } })).toBe('Dawn: end the night?');
  });
  const ask = (...rows: NightRowCharacter[]) => dawnQuestion(nightOf(...rows), id => NAMES[id]);

  it('leaves out who is dead already, marked by hand', () => {
    const r = row({ step: step({ prefill: result({ deaths: die('s1', 's2') }) }) });
    expect(dawnQuestion(nightOf(r), id => NAMES[id], ['s1'])).toBe('Dawn now? (1 step is not confirmed: Bo is due to die.) Open prompts will close.');
    expect(dawnQuestion(nightOf(r), id => NAMES[id], ['s1', 's2'])).toBe('Dawn now? (1 step is not confirmed.) Open prompts will close.');
  });

  it('says when somebody is still to be picked to die', () => {
    const pick = step({ prefill: result({ outcome: 'recorded' }), choices: [{ kind: 'pick_victim', victims: [{ death: { ...die('s1')[0], sourceCharacterId: 'gossip', sourceSeatId: 's3' }, effects: [] }] }] });
    expect(ask(row({ step: pick }))).toBe('Dawn now? (1 step is not confirmed: who dies is still to be picked.) Open prompts will close.');
    expect(ask(row({ step: pick }), row({ step: step({ prefill: result({ deaths: die('s2') }) }) })))
      .toBe('Dawn now? (2 steps are not confirmed: Bo is due to die, who dies is still to be picked.) Open prompts will close.');
  });

  it('is plain when nothing is left', () => {
    expect(ask(row({ step: step({ confirmed: result() }) }))).toBe('Dawn: end the night?');
  });

  it('names everyone an unconfirmed step would kill', () => {
    expect(ask(row({ step: step() }))).toBe('Dawn now? (1 step is not confirmed.) Open prompts will close.');
    expect(ask(row({ step: step({ prefill: result({ deaths: die('s1') }) }) }))).toBe('Dawn now? (1 step is not confirmed: Ann is due to die.) Open prompts will close.');
    expect(ask(row({ step: step({ prefill: result({ deaths: die('s1', 's2') }) }) }), row({ step: step() })))
      .toBe('Dawn now? (2 steps are not confirmed: Ann and Bo are due to die.) Open prompts will close.');
  });
});

describe('the Evil Twin and the Fang Gu', () => {
  const tells = (to: string, about: string, characterId: string) => ({ seatId: to, draft: { type: 'players' as const, playerSeatIds: [about], characterId } });
  const twins = [{ seatId: 's1', infoFor: [tells('s4', 's1', 'fool'), tells('s1', 's4', 'eviltwin')] }];
  const button = (out: string, name: string) => out.match(new RegExp(`<button[^>]*>${name}</button>`))![0];

  it('asks for the good twin, and cannot be confirmed without one', () => {
    const r = row({ step: step({ prefill: result({ outcome: 'recorded' }), choices: [{ kind: 'pick_twin', twins }] }) });
    const out = html(r);
    expect(out).toContain('Who is the good twin?');
    expect(button(out, 'Confirm')).toContain('disabled=""');
    expect(dawnQuestion(nightOf(r), id => NAMES[id])).toContain('the good twin is still to be picked');
  });

  it('says what each twin learns once confirmed', () => {
    const out = html(row({ step: step({ confirmed: result({ outcome: 'recorded', infoFor: twins[0].infoFor }) }) }));
    expect(out).toContain('Di learns at dawn that Ann is the Fool.');
    expect(out).toContain('Ann learns at dawn that Di is the Evil Twin, and that they are the good twin.');
  });

  it('says the sides the right way round when the Evil Twin is a good player', () => {
    const sides = { seats: Object.entries(NAMES).map(([id, displayName]) => ({ id, displayName, alignment: id === 's4' ? 'good' : 'evil' })) } as unknown as Partial<StView>;
    const picking = renderNight(nightOf(row({ step: step({ prefill: result({ outcome: 'recorded' }), choices: [{ kind: 'pick_twin', twins }] }) })), sides);
    expect(picking).toContain('Which evil player is their twin?');
    expect(picking).not.toContain('Who is the good twin?');
    const done = renderNight(nightOf(row({ step: step({ confirmed: result({ outcome: 'recorded', infoFor: twins[0].infoFor }) }) })), sides);
    expect(done).toContain('Ann learns at dawn that Di is the Evil Twin but is good, and that they are the evil one of the pair.');
    expect(done).not.toContain('that they are the good twin');
  });

  it('says who dies and who becomes the Demon when it jumps', () => {
    const out = html(row({ step: step({ prefill: result({
      deaths: [{ seatId: 's4', cause: 'starpass_self_kill' }], effects: [{ seatId: 's4', effect: 'used', endsPhase: null }],
      roleChanges: [{ seatId: 's1', toCharacterId: 'po', toAlignment: 'evil' }],
    }) }) }));
    expect(out).toContain('Di dies.');
    expect(out).toContain('Ann becomes the Po, on the evil team. They learn it at dawn.');
    expect(out).not.toContain('used their ability');
  });

  it('warns by day about executing the good twin, and when the twins are on the same side', () => {
    const day = (sameSide: boolean, impairedSeatIds: string[] = [], goodHolder = false) => ({
      phase: 'D2', playMode: 'in_person', loggingLevel: 'light', aliveCount: 2, threshold: 1, nominations: [], exiles: [], diedLastNightSeatIds: [],
      deathsToday: [], shotsToday: [], executionDone: false, impairedSeatIds, slayerUsedSeatIds: [], twins: { evilSeatId: goodHolder ? 's1' : 's4', goodSeatId: goodHolder ? 's4' : 's1', holderSeatId: 's4', sameSide },
    });
    const render = (d: object) => {
      const view = {
        game: { id: 'g', playMode: 'in_person', status: 'in_progress', now: new Date().toISOString(), timer: null }, characters: [], day: d,
        seats: Object.entries(NAMES).map(([id, displayName]) => ({ id, displayName, isAlive: true, currentCharacterId: id === 's4' ? 'eviltwin' : 'artist', drunkShownCharacterId: null })),
      } as unknown as StView;
      return renderToStaticMarkup(createElement(ConfirmProvider, null, createElement(DayPanel, { view, act: async () => undefined, offsetMs: 0 })));
    };
    expect(render(day(false))).toContain('If Ann is executed, evil wins.');
    expect(render(day(false, ['s4']))).not.toContain('evil wins');
    expect(render(day(true))).toContain('are on the same side now');
    const swapped = render(day(false, [], true));
    expect(swapped).toContain('Twins: Di (');
    expect(swapped).toContain('If Di is executed, evil wins.');
    expect(render(day(false, ['s4'], true))).not.toContain('evil wins');
  });
});

describe('what the Storyteller must read before dawn', () => {
  const button = (html: string, name: string) => html.match(new RegExp(`<button[^>]*>${name}</button>`))?.[0];
  const unread = { key: 'k', done: false };

  it('greys out Dawn and lists what is left, with a button beside the choice', () => {
    const out = renderNight(nightOf(row({ review: unread })));
    expect(button(out, 'Dawn')).toContain('disabled=""');
    expect(out).toContain('Before dawn, read or confirm: Po (Di).');
    expect(button(out, 'I understand')).toBeDefined();
  });

  it('lets Dawn through once it is read, and says that an unconfirmed result does not happen', () => {
    const out = renderNight(nightOf(row({ review: { ...unread, done: true }, step: step() })));
    expect(button(out, 'Dawn')).not.toContain('disabled=""');
    expect(button(out, 'I understand')).toBeUndefined();
    expect(out).toContain('✓ Understood');
    expect(out).toContain('Not confirmed, so nothing happens at dawn.');
  });

  it('offers no such button where the step must be confirmed', () => {
    const picking = step({ choices: [{ kind: 'pick_twin', twins: [{ seatId: 's1', infoFor: [] }] }] });
    const out = renderNight(nightOf(row({ step: picking, review: { ...unread, mustConfirm: true } })));
    expect(button(out, 'Dawn')).toContain('disabled=""');
    expect(button(out, 'I understand')).toBeUndefined();
  });

  it('says who is poisoned, drunk or under a Vortox, by whom, and the true answer', () => {
    const info = { kind: 'chef', suggestion: null, sent: null, registrationPossible: true, note: null, trueText: 'TRUE ANSWER',
      registers: [{ seatId: 's1', characterId: 'imp', asEvil: true, reading: 'OTHER ANSWER' }] };
    const out = html(row({ review: unread, info, affected: [
      { kind: 'poisoned', by: 'po', bySeatId: 's2' }, { kind: 'drunk', by: 'po', bySeatId: 's4' }, { kind: 'false_info', by: 'po', bySeatId: 's3' }, { kind: 'poisoned', by: null, bySeatId: null },
    ] }));
    expect(out).toContain('Di is poisoned by the Po (Bo). Their ability is not working. Anything you tell them can be true or false.');
    expect(out).toContain('Di is drunk (Po).');
    expect(out).toContain('Di must get false info: the Po (Cy) is in play.');
    expect(out).toContain('Di is poisoned by you.');
    expect(out).toContain('TRUE ANSWER');
    expect(out).toContain('who can count as evil.');
    expect(out).toContain('OTHER ANSWER');
  });
});

describe('the "What happens" box', () => {
  it('shows a turn with nothing to confirm in words, with the names in', () => {
    const out = html(row({ happens: ['If {s2} nominates tomorrow, {s2} dies.'] }));
    expect(out).toContain('What happens');
    expect(out).toContain('If Bo nominates tomorrow, Bo dies.');
  });

  it('adds the note to a result, in place of "Nothing happens."', () => {
    const out = html(row({ happens: ['{s3} is not the Demon.'], step: step({ prefill: result({ outcome: 'recorded' }) }) }));
    expect(out).toContain('Cy is not the Demon.');
    expect(out).not.toContain('Nothing happens.');
    expect(out.match(/What happens/g)).toHaveLength(1);
  });
});
