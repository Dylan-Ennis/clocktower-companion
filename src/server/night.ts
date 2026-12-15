import type { Db } from '@/server/db';
import { getCharacter } from '@/lib/characters';
import { moduleOrNull } from '@/lib/characters/abilities/registry';
import type { ActiveEffect, EffectKind, NightState } from '@/lib/characters/abilities/types';
import { actingCharacterFor, type NightSeat } from '@/lib/rules/nightChecklist';
import { nightFacts, standingWhenActed, type FactAction, type FactSeat, type NightFacts } from '@/lib/rules/nightFacts';
import { duskPromptFor } from '@/lib/rules/prompts';
import { AppError } from '@/server/errors';
import { logEvent } from '@/server/events';
import { autoSendInfoAtDawn, dropInfoForTheDeadAtDawn, recheckInfoAtDawn } from '@/server/nightInfo';
import { isUuid } from '@/server/sql';

/** Doorbell channels to ring once the change is committed. Never sent back to the caller. */
export interface Rings {
  ring: string[];
}

export interface SnapshotSeat extends FactSeat {
  playerId: string;
  displayName: string;
  channelKey: string;
  drunkShownCharacterId: string | null;
}

export interface NightGame {
  id: string;
  status: string;
  current_phase: string | null;
  st_channel_key: string;
  /** The table screen's doorbell channel: rung whenever something the whole room can see changes. */
  table_channel_key: string;
  play_mode: 'in_person' | 'online';
}

/** 'N3' → 3, 'D12' → 12. */
export function nightNumber(phase: string): number {
  return Number(phase.slice(1));
}

export async function lockNightGame(tx: Db, gameId: string): Promise<NightGame> {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const { rows } = await tx.query<NightGame>(
    'select id, status, current_phase, st_channel_key, table_channel_key, play_mode::text as play_mode from games where id = $1 for update',
    [gameId],
  );
  if (!rows[0]) throw new AppError('NOT_FOUND', 'Game not found');
  return rows[0];
}

/** The game's current night phase, or INVALID_STATE. */
export function requireNight(game: NightGame): string {
  if (game.status !== 'in_progress' || !game.current_phase?.startsWith('N')) {
    throw new AppError('INVALID_STATE', 'It is not night');
  }
  return game.current_phase;
}

/** Every seat as it was at dusk of this night, in seat order. Empty before Dusk. */
export async function loadSnapshot(tx: Db, gameId: string, phase: string): Promise<SnapshotSeat[]> {
  const { rows } = await tx.query<{
    seat_id: string; seat_number: number; character_id: string; acting_character_id: string; alive_at_dusk: boolean;
    player_id: string; display_name: string; channel_key: string; drunk_shown_character_id: string | null;
  }>(
    `select np.seat_id, s.seat_number, np.character_id, np.acting_character_id, np.alive_at_dusk,
            s.player_id, p.display_name, s.channel_key, s.drunk_shown_character_id
     from night_prompts np
     join seats s on s.id = np.seat_id
     join players p on p.id = s.player_id
     where np.game_id = $1 and np.phase = $2 and np.kind = 'dusk'
     order by s.seat_number`,
    [gameId, phase],
  );
  return rows.map(r => ({
    seatId: r.seat_id, seatNumber: r.seat_number, characterId: r.character_id, actingAs: r.acting_character_id,
    aliveAtDusk: r.alive_at_dusk, playerId: r.player_id, displayName: r.display_name, channelKey: r.channel_key,
    drunkShownCharacterId: r.drunk_shown_character_id,
  }));
}

export type LoadedAction = FactAction & {
  /** The night_actions row: a confirmed step's rows carry it as their step_action_id. */
  id: string;
  kind: 'dusk' | 'triggered';
  submittedAt: string;
  outcome: string | null;
};

/** Tonight's submissions (as seat ids) and what they add up to. */
export async function loadFacts(
  tx: Db, gameId: string, phase: string, snapshot: SnapshotSeat[],
): Promise<{ facts: NightFacts; actions: LoadedAction[]; overrides: Record<string, boolean | null> }> {
  const seatOfPlayer = new Map(snapshot.map(s => [s.playerId, s.seatId]));
  const { rows } = await tx.query<{
    id: string; player_id: string; character_id_used: string; target_1_id: string | null; target_2_id: string | null;
    submitted_at: string; outcome: string | null;
  }>(
    `select id, player_id, character_id_used, target_1_id, target_2_id, submitted_at::text as submitted_at, outcome::text as outcome
     from night_actions where game_id = $1 and phase = $2 order by submitted_at`,
    [gameId, phase],
  );
  const actions: LoadedAction[] = rows.flatMap(r => {
    const seatId = seatOfPlayer.get(r.player_id);
    if (!seatId) return [];
    const targets = [r.target_1_id, r.target_2_id].filter((t): t is string => t !== null).map(t => seatOfPlayer.get(t) ?? t);
    return [{
      id: r.id,
      seatId,
      actingAs: r.character_id_used,
      targetSeatIds: targets,
      kind: getCharacter(r.character_id_used).wake === 'triggered' ? 'triggered' : 'dusk',
      submittedAt: r.submitted_at,
      outcome: r.outcome,
    }];
  });
  const { rows: calls } = await tx.query<{ seat_id: string; st_poisoned: boolean | null }>(
    `select seat_id, st_poisoned from night_prompts where game_id = $1 and phase = $2 and kind = 'dusk' and st_poisoned is not null`,
    [gameId, phase],
  );
  const overrides = Object.fromEntries(calls.map(c => [c.seat_id, c.st_poisoned]));
  const facts = nightFacts(snapshot, actions.filter(a => a.kind === 'dusk'), overrides);
  return { facts, actions, overrides };
}

/** The seat that took over as the Demon (the Scarlet Woman) during the day before this night, if any. */
export async function becameDemonToday(tx: Db, gameId: string, night: number): Promise<string | null> {
  if (night < 2) return null;
  const { rows } = await tx.query<{ id: string; to_character_id: string | null }>(
    `select s.id, rc.to_character_id from role_changes rc join seats s on s.game_id = rc.game_id and s.player_id = rc.player_id
     where rc.game_id = $1 and rc.phase = $2 and rc.cause in ('scarlet_woman')`,
    [gameId, `D${night - 1}`],
  );
  return rows.find(r => r.to_character_id !== null && getCharacter(r.to_character_id).team === 'demon')?.id ?? null;
}

/** Whether someone was executed during the day before this night (for the Undertaker). */
export async function executedToday(tx: Db, gameId: string, night: number): Promise<boolean> {
  if (night < 2) return false;
  // An executed nomination counts even if the nominee was already dead; so does a Virgin trigger.
  const { rows } = await tx.query(
    `select 1 from nominations where game_id = $1 and phase = $2 and executed
     union all
     select 1 from deaths where game_id = $1 and phase = $2 and cause in ('execution', 'virgin_trigger')
     limit 1`,
    [gameId, `D${night - 1}`]);
  return rows.length > 0;
}

/**
 * Whether an effect's source is out of play now, for an effect that needs a live source (the
 * Poisoner's poison): its seat is dead, or no longer holds the character that made the effect.
 * Any other effect, or one with no source (the Storyteller's own call), never ends this way.
 */
export async function sourceGone(
  tx: Db, gameId: string, effect: Pick<ActiveEffect, 'sourceSeatId' | 'sourceCharacterId' | 'needsLiveSource'>,
): Promise<boolean> {
  if (!effect.needsLiveSource || !effect.sourceSeatId) return false;
  const { rows: [seat] } = await tx.query<{ is_alive: boolean; current_character_id: string }>(
    'select is_alive, current_character_id from seats where game_id = $1 and id = $2', [gameId, effect.sourceSeatId]);
  return !seat || !seat.is_alive || (effect.sourceCharacterId !== null && seat.current_character_id !== effect.sourceCharacterId);
}

/** Whether the source of tonight's live-source poison (`facts.poisonerSeatId`) is out of play now. */
export async function liveSourceGone(tx: Db, gameId: string, facts: NightFacts, snapshot: SnapshotSeat[]): Promise<boolean> {
  const source = snapshot.find(s => s.seatId === facts.poisonerSeatId);
  if (!source) return false;
  return sourceGone(tx, gameId, { sourceSeatId: source.seatId, sourceCharacterId: source.characterId, needsLiveSource: true });
}

/** The Demon in play at dusk (the first seat whose real character is a Demon), or null. */
export function demonInPlay(snapshot: Pick<SnapshotSeat, 'characterId'>[]): string | null {
  return snapshot.find(s => getCharacter(s.characterId).team === 'demon')?.characterId ?? null;
}

/** Whether a character acts after the Demon in play on nights after the first. */
export function actsAfterDemon(characterId: string, demonCharacterId: string | null): boolean {
  if (demonCharacterId === null) return false;
  const order = getCharacter(characterId).otherNightOrder;
  const demon = getCharacter(demonCharacterId).otherNightOrder;
  return order !== null && demon !== null && order > demon;
}

/** Whether this character's module resolves a step the Storyteller confirms (the Demon's kill). */
export function resolvesStep(characterId: string): boolean {
  return !!moduleOrNull(characterId)?.resolve;
}

/** Whether the effect this character makes needs a live source (the Poisoner's poison does): its module says. */
function needsLiveSource(characterId: string, effect: EffectKind): boolean {
  const auto = moduleOrNull(characterId)?.autoEffect;
  return !!auto && auto.effect === effect && auto.needsLiveSource;
}

/**
 * Seats poisoned during day k: poison from night k lasts through the day, but poison that needs
 * a live source (the Poisoner's) only while that source is alive and still the same character.
 * Read live, so undoing a death brings the poison back. A row saved before sources were recorded
 * has a source player but no source character: its source is the character that player had at
 * that night's dusk.
 */
export async function poisonedOnDay(tx: Db, gameId: string, day: number): Promise<Set<string>> {
  const { rows } = await tx.query<{
    seat_id: string; has_source: boolean; source_character_id: string | null; source_alive: boolean | null; source_now: string | null;
  }>(
    `select s.id as seat_id, e.source_player_id is not null as has_source,
            coalesce(e.source_character_id, np.character_id) as source_character_id,
            src.is_alive as source_alive, src.current_character_id as source_now
     from status_effects e
     join seats s on s.game_id = e.game_id and s.player_id = e.player_id
     left join seats src on src.game_id = e.game_id and src.player_id = e.source_player_id
     left join night_prompts np on np.game_id = e.game_id and np.phase = e.phase and np.seat_id = src.id and np.kind = 'dusk'
     where e.game_id = $1 and e.phase = $2 and e.effect = 'poisoned'`,
    [gameId, `N${day}`]);
  const holds = (r: (typeof rows)[number]) => {
    if (!r.has_source) return true;
    if (r.source_character_id === null) return !!r.source_alive;
    if (!needsLiveSource(r.source_character_id, 'poisoned')) return true;
    return !!r.source_alive && r.source_now === r.source_character_id;
  };
  return new Set(rows.filter(holds).map(r => r.seat_id));
}

/**
 * Each dusk action's automatic effects (the first action per character, as nightFacts counts
 * them), with the action they came from. Health is not asked: this says what an action makes,
 * not whether it worked.
 */
function autoEffects(actions: LoadedAction[], snapshot: SnapshotSeat[]): { effect: ActiveEffect; actionId: string }[] {
  const state: NightState = {
    night: 0,
    seats: snapshot.map(s => ({
      seatId: s.seatId, seatNumber: s.seatNumber, characterId: s.characterId,
      shownCharacterId: s.actingAs !== s.characterId ? s.actingAs : null,
      alignment: getCharacter(s.characterId).defaultAlignment, aliveAtDusk: s.aliveAtDusk,
    })),
    effects: [],
  };
  const seen = new Set<string>();
  return actions.filter(a => a.kind === 'dusk').flatMap(a => {
    if (seen.has(a.actingAs)) return [];
    seen.add(a.actingAs);
    const made = moduleOrNull(a.actingAs)?.resolveAuto?.({ seatId: a.seatId, actingAs: a.actingAs, targetSeatIds: a.targetSeatIds }, state) ?? [];
    return made.map(effect => ({ effect, actionId: a.id }));
  });
}

/** Where an effect row came from: the seat, character and action (step) that made it. */
export type EffectSource = { seatId: string | null; characterId: string | null; actionId: string | null };

/**
 * The source of a poison row at dawn. `by` is the character `nightFacts` says poisoned the seat
 * ('storyteller' for the Storyteller's own call, which has no source). It is matched against what
 * each action makes, so every poison names its own source; if nothing matches, the character that
 * acted still names the poison.
 */
export function poisonSource(
  made: { effect: ActiveEffect; actionId: string }[],
  actions: Pick<LoadedAction, 'id' | 'seatId' | 'actingAs'>[],
  seatId: string,
  by: string,
): EffectSource | null {
  if (by === 'storyteller') return null;
  const m = made.find(x => x.effect.effect === 'poisoned' && x.effect.seatId === seatId && x.effect.sourceCharacterId === by);
  if (m) return { seatId: m.effect.sourceSeatId, characterId: m.effect.sourceCharacterId, actionId: m.actionId };
  const a = actions.find(x => x.actingAs === by);
  return { seatId: a?.seatId ?? null, characterId: by, actionId: a?.id ?? null };
}

async function startPhase(tx: Db, gameId: string, from: string, to: string): Promise<void> {
  await tx.query('update phases set ended_at = now() where game_id = $1 and phase = $2', [gameId, from]);
  const { rows: [{ alive }] } = await tx.query<{ alive: number }>(
    'select count(*)::int as alive from seats where game_id = $1 and is_alive', [gameId]);
  await tx.query('insert into phases (game_id, phase, alive_count_at_start) values ($1, $2, $3)', [gameId, to, alive]);
  await tx.query('update games set current_phase = $2 where id = $1', [gameId, to]);
}

async function everyone(tx: Db, game: NightGame): Promise<string[]> {
  const { rows } = await tx.query<{ channel_key: string }>(
    'select channel_key from seats where game_id = $1 order by seat_number', [game.id]);
  return [...rows.map(r => r.channel_key), game.st_channel_key, game.table_channel_key];
}

/** The ST's Dusk: every seat gets exactly one prompt, all at once. */
export async function openNight(db: Db, gameId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    if (game.status !== 'in_progress' || !game.current_phase) throw new AppError('INVALID_STATE', 'The game is not running');

    let phase: string;
    if (game.current_phase === 'N1') {
      const { rows } = await tx.query(`select 1 from night_prompts where game_id = $1 and phase = 'N1' limit 1`, [gameId]);
      if (rows.length) throw new AppError('INVALID_STATE', 'The night has already begun');
      phase = 'N1';
    } else if (game.current_phase.startsWith('D')) {
      phase = `N${nightNumber(game.current_phase) + 1}`;
      await startPhase(tx, gameId, game.current_phase, phase);
      // The day is over, and so is its timer.
      await tx.query('update games set day_timer_ends_at = null where id = $1', [gameId]);
    } else {
      throw new AppError('INVALID_STATE', 'The night has already begun');
    }
    const night = nightNumber(phase);

    const becameDemonTodaySeatId = await becameDemonToday(tx, gameId, night);

    const { rows: seats } = await tx.query<{
      id: string; current_character_id: string; drunk_shown_character_id: string | null; is_alive: boolean;
    }>(
      'select id, current_character_id, drunk_shown_character_id, is_alive from seats where game_id = $1 order by seat_number',
      [gameId],
    );
    for (const s of seats) {
      const seat: NightSeat = {
        seatId: s.id, characterId: s.current_character_id, drunkShownCharacterId: s.drunk_shown_character_id, aliveAtDusk: s.is_alive,
      };
      const prompt = duskPromptFor(seat, night, becameDemonTodaySeatId);
      await tx.query(
        `insert into night_prompts (game_id, phase, seat_id, kind, character_id, acting_character_id, alive_at_dusk,
                                    title, header, choose_count, allow_self, record_as)
         values ($1, $2, $3, 'dusk', $4, $5, $6, $7, $8, $9, $10, $11)`,
        [gameId, phase, s.id, s.current_character_id, actingCharacterFor(seat).id, s.is_alive,
          prompt.title, prompt.header, prompt.count, prompt.allowSelf, prompt.recordAs],
      );
    }
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'night_opened' });
    return { ring: await everyone(tx, game) };
  });
}

/**
 * The dawn release: every seat gets its card at the same moment. A Minion who became the Imp
 * tonight learns it; sent info is released; everyone else gets "Nothing new for you tonight".
 */
async function releaseDawnCards(tx: Db, gameId: string, phase: string): Promise<void> {
  // Written as a sentence so it looks like every other dawn card (a role token would stand out).
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, shown_character_id, info_text, info_is_true, released_at)
     select rc.game_id, rc.phase, rc.player_id, 'role_reminder', rc.to_character_id,
            'You are now the ' || c.name || '. ' || c.ability_text, 'true', now()
     from role_changes rc join characters c on c.id = rc.to_character_id
     where rc.game_id = $1 and rc.phase = $2 and rc.cause = 'starpass'`,
    [gameId, phase]);
  await tx.query(
    'update info_given set released_at = now() where game_id = $1 and phase = $2 and released_at is null',
    [gameId, phase]);
  await tx.query(
    `insert into info_given (game_id, phase, player_id, info_type, info_text, released_at)
     select s.game_id, $2::text, s.player_id, 'nothing', 'Nothing new for you tonight.', now()
     from seats s
     where s.game_id = $1 and not exists (
       select 1 from info_given i
       where i.game_id = s.game_id and i.phase = $2::text and i.player_id = s.player_id
         -- Only a card released by this dawn counts. Anything shown earlier tonight (the
         -- Ravenkeeper's answer, a re-sent role) doesn't, so every phone still lights up now.
         and i.released_at = now()
     )`,
    [gameId, phase]);
}

/** The ST's Dawn: records tonight's effects, closes the prompts and starts the day. */
export async function dawn(db: Db, gameId: string): Promise<Rings> {
  return db.transaction(async tx => {
    const game = await lockNightGame(tx, gameId);
    const phase = requireNight(game);
    const snapshot = await loadSnapshot(tx, gameId, phase);
    if (snapshot.length === 0) throw new AppError('INVALID_STATE', 'Send the night prompts (Dusk) first');
    const { facts, actions } = await loadFacts(tx, gameId, phase, snapshot);
    const bySeat = new Map(snapshot.map(s => [s.seatId, s]));
    const playerOf = (seatId: string | null) => (seatId ? (bySeat.get(seatId)?.playerId ?? null) : null);
    const gone = await liveSourceGone(tx, gameId, facts, snapshot);
    const demon = demonInPlay(snapshot);

    for (const a of actions) {
      const seat = bySeat.get(a.seatId)!;
      const stood = standingWhenActed(facts, seat, actsAfterDemon(a.actingAs, demon), gone);
      await tx.query(
        `update night_actions set was_poisoned = $4, was_drunk = $5, ability_worked = coalesce(ability_worked, $6)
         where game_id = $1 and phase = $2 and player_id = $3`,
        // was_drunk: the seat's own character never works (the Drunk).
        [gameId, phase, seat.playerId, Boolean(stood.poisonedBy), !!moduleOrNull(seat.characterId)?.neverWorks, stood.worked],
      );
    }

    const made = autoEffects(actions, snapshot);
    const madeOn = (kind: EffectKind, seatId: string): EffectSource | null => {
      const m = made.find(x => x.effect.effect === kind && x.effect.seatId === seatId);
      return m ? { seatId: m.effect.sourceSeatId, characterId: m.effect.sourceCharacterId, actionId: m.actionId } : null;
    };
    const effect = (seatId: string, kind: EffectKind, source: EffectSource | null) =>
      tx.query(
        `insert into status_effects (game_id, phase, player_id, effect, source_player_id, source_character_id, step_action_id)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [gameId, phase, playerOf(seatId), kind, playerOf(source?.seatId ?? null), source?.characterId ?? null, source?.actionId ?? null],
      );
    for (const [seatId, by] of Object.entries(facts.poisonedBy)) {
      await effect(seatId, 'poisoned', poisonSource(made, actions, seatId, by));
    }
    if (facts.protectedSeatId) await effect(facts.protectedSeatId, 'protected', madeOn('protected', facts.protectedSeatId));
    if (facts.masterSeatId) await effect(facts.masterSeatId, 'master', madeOn('master', facts.masterSeatId));

    await tx.query(
      'update night_prompts set closed_at = now() where game_id = $1 and phase = $2 and closed_at is null',
      [gameId, phase],
    );
    await dropInfoForTheDeadAtDawn(tx, gameId, phase, snapshot);
    await autoSendInfoAtDawn(tx, gameId, phase, snapshot);
    await recheckInfoAtDawn(tx, gameId, phase);
    await releaseDawnCards(tx, gameId, phase);
    await startPhase(tx, gameId, phase, `D${nightNumber(phase)}`);
    await logEvent(tx, { gameId, phase, actor: 'st', type: 'dawn' });
    return { ring: await everyone(tx, game) };
  });
}
