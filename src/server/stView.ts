import type { Db } from '@/server/db';
import { charactersForScript, getScript, type Character } from '@/lib/characters';
import { moduleFor } from '@/lib/characters/abilities/registry';
import { effectCounts, liveEffects } from '@/lib/characters/abilities/health';
import { twinSides } from '@/lib/rules/twins';
import type { SetupDraft } from '@/lib/rules/validateSetup';
import { AppError } from '@/server/errors';
import { appearsDeadSql, loadActiveEffects } from '@/server/effects';
import { dayView, UNDOABLE_DEATH_SQL, type DayView } from '@/server/day';
import { winSuggestion, type WinReason, type WinSuggestion } from '@/server/endGame';
import { nightView, type NightView } from '@/server/nightSt';
import { isUuid } from '@/server/sql';
import { storytellerRulingsView, type RulingsView } from '@/server/storytellerRulings';
import { abilityGrants, type AbilityGrant } from '@/server/travellerAbilityState';

export interface StSeat extends AbilityGrant {
  id: string;
  playerId: string;
  seatNumber: number;
  displayName: string;
  travellerRole?: string;
  travellerType?: string;
  baristaTruth?: boolean;
  released: boolean;
  currentCharacterId: string | null;
  drunkShownCharacterId: string | null;
  alignment: 'good' | 'evil' | null;
  /** Really alive. `looksDead`: but dead for everyone else at the table, with tonight's deaths in it. */
  isAlive: boolean;
  looksDead: boolean;
  ghostVoteUsed: boolean;
  revealedRole: boolean;
  /** This seat's (latest) death, if it happened in the current phase and the Storyteller can still undo it. */
  undoableDeathId: string | null;
  /** Their own ability can kill them at any moment (the Tinker): the Storyteller has a button for it. */
  diesAnytime: boolean;
  /** The good twin of the player in this seat, for the rest of the game. Not `current` once there is a newer pair, or the pair's Evil Twin is another character. */
  goodTwin?: { withSeatId: string; current: boolean };
}

export type StCharacter = Pick<Character, 'id' | 'name' | 'team' | 'defaultAlignment' | 'abilityText'>;

export interface StView {
  game: {
    id: string; roomCode: string; status: string; playerCount: number; currentPhase: string | null; isPractice: boolean; scriptId: string; channelKey: string;
    /** The day timer's end (by day only), and the server's clock to count down against. */
    timer: { endsAt: string } | null; now: string;
    playMode: 'in_person' | 'online';
    travellerCount?: number;
    customRoleIds?: string[];
  };
  seats: StSeat[];
  departedSeats?: { id: string; displayName: string }[];
  /** The live night (or day) controls; null until the game starts. */
  night: NightView | null;
  /** The day log; null outside the day. */
  day: DayView | null;
  /** The win suggestion while the game runs, and the result once it has ended. */
  end: { suggestion: WinSuggestion | null; mayorHint: boolean; result: { team: 'good' | 'evil'; reason: WinReason; notes: string | null } | null };
  setup: { bluffs: (string | null)[]; redHerringSeatId: string | null; drunkShownCharacterId: string | null; baronInPlay: boolean } | null;
  setupDraft?: SetupDraft;
  characters: StCharacter[];
  storytellerRulings?: RulingsView;
  travellerUses?: { seatId: string; ability: string; phase: string; targetSeatId: string | null; detail: { accepts?: boolean; resolved?: boolean } }[];
}

/** The grimoire: the only view that carries characters. Callers must check requireStoryteller first. */
export async function stView(db: Db, gameId: string): Promise<StView> {
  if (!isUuid(gameId)) throw new AppError('NOT_FOUND', 'Game not found');
  const { rows: [g] } = await db.query<{
    id: string; room_code: string; status: string; player_count: number; current_phase: string | null; is_practice: boolean; script_id: string;
    st_channel_key: string; winning_team: 'good' | 'evil' | null; win_reason: WinReason | null; notes: string | null;
    day_timer_ends_at: Date | string | null; now: Date | string; play_mode: 'in_person' | 'online';
    setup_draft: SetupDraft | null;
    custom_role_ids: string[] | null;
  }>(
    `select id, room_code, status, player_count, current_phase, is_practice, script_id, st_channel_key, winning_team, win_reason::text as win_reason, notes,
            day_timer_ends_at, now() as now, play_mode::text as play_mode, custom_role_ids,
            (select draft from game_setup_drafts where game_id = games.id) as setup_draft
     from games where id = $1`, [gameId]);
  if (!g) throw new AppError('NOT_FOUND', 'Game not found');

  const { rows: seatRows } = await db.query<{
    id: string; player_id: string; seat_number: number; display_name: string; released_at: string | null;
    current_character_id: string | null; drunk_shown_character_id: string | null; current_alignment: 'good' | 'evil' | null;
    is_alive: boolean; looks_dead: boolean; ghost_vote_used: boolean; revealed_role: boolean; undoable_death_id: string | null;
    traveller_role: string | null; traveller_type: string | null; departed: boolean;
  }>(
    `select s.id, s.player_id, s.seat_number, p.display_name, s.released_at, s.current_character_id,
            s.drunk_shown_character_id, s.current_alignment, s.is_alive, ${appearsDeadSql('s')} as looks_dead, s.ghost_vote_used,
            s.traveller_role, s.traveller_type, s.traveller_departed_at is not null as departed,
            exists (select 1 from info_given i where i.game_id = s.game_id and i.player_id = s.player_id
                    and i.info_type = 'role' and i.viewed_at is not null) as revealed_role,
            (select d.id from deaths d where d.game_id = s.game_id and d.player_id = s.player_id and d.phase = $2
                    and ${UNDOABLE_DEATH_SQL} order by d.created_at desc, d.id limit 1) as undoable_death_id
     from seats s join players p on p.id = s.player_id
     where s.game_id = $1 order by s.seat_number`,
    [gameId, g.status === 'in_progress' ? (g.current_phase ?? '') : ''],
  );

  const { rows: setupRows } = await db.query<{
    demon_bluff_1: string | null; demon_bluff_2: string | null; demon_bluff_3: string | null;
    red_herring_player_id: string | null; drunk_shown_character_id: string | null; baron_in_play: boolean;
  }>('select * from game_setup where game_id = $1', [gameId]);
  const s = setupRows[0];
  const pairing = charactersForScript(g.script_id, g.custom_role_ids).filter(c => moduleFor(c.id).hasTwin).map(c => c.id);
  const { rows: twins } = !pairing.length ? { rows: [] } : await db.query<{ other: string; holder: string }>(
    `select i.player_id as other, i.shown_player_ids[1] as holder from info_given i join night_actions a on a.id = i.step_action_id
     where i.game_id = $1 and a.character_id_used = any($2::text[]) and i.shown_character_id = a.character_id_used order by i.sent_at`,
    [gameId, pairing]);
  const goodTwins = new Map(twins.flatMap((t, i) => {
    const [holder, other] = [t.holder, t.other].map(id => seatRows.find(seat => seat.player_id === id));
    if (!holder || !other) return [];
    const { good, evil } = twinSides({ ...holder, alignment: holder.current_alignment }, { ...other, alignment: other.current_alignment });
    const current = i === twins.length - 1 && pairing.includes(holder.current_character_id ?? '');
    return [[good.id, { withSeatId: evil.id, current }] as const];
  }));
  const departedSeats = seatRows.filter(seat => seat.departed).map(seat => ({ id: seat.id, displayName: seat.display_name }));
  const storytellerRulings = g.status === 'in_progress' && g.current_phase && getScript(g.script_id).storytellerRulings
    ? await storytellerRulingsView(db, g.id, g.current_phase)
    : null;
  const hasTravellers = g.status === 'in_progress' && g.current_phase && seatRows.some(seat => seat.traveller_type && !seat.departed);
  const grants = g.status === 'in_progress' && g.current_phase
    ? await abilityGrants(db, gameId, g.current_phase, seatRows.filter(s => !s.departed)
      .map(s => ({ seatId: s.id, characterId: s.current_character_id, travellerType: s.traveller_type })))
    : new Map<string, AbilityGrant>();
  const effects = hasTravellers && seatRows.some(seat => !seat.departed && seat.traveller_type === 'barista')
    ? liveEffects(await loadActiveEffects(db, gameId, g.current_phase!), seatRows.map(seat => ({
      seatId: seat.id, characterId: seat.current_character_id ?? '', alive: seat.is_alive && !seat.departed, ...grants.get(seat.id),
    }))) : [];
  const truthful = new Set(effects.filter(e => e.effect === 'sober' && e.sourceSeatId !== e.seatId && effectCounts(e, effects)).map(e => e.seatId));
  const uses = hasTravellers ? (await db.query<NonNullable<StView['travellerUses']>[number]>(
    `select seat_id as "seatId", ability, phase, target_seat_id as "targetSeatId", detail
     from traveller_ability_actions where game_id = $1 and (phase = $2 or ability in ('apprentice', 'bonecollector', 'judge'))
     order by created_at`, [gameId, g.current_phase])).rows : undefined;

  return {
    game: {
      id: g.id, roomCode: g.room_code, status: g.status, playerCount: g.player_count,
      currentPhase: g.current_phase, isPractice: g.is_practice, scriptId: g.script_id, channelKey: g.st_channel_key,
      timer: g.status === 'in_progress' && g.current_phase?.startsWith('D') && g.day_timer_ends_at
        ? { endsAt: new Date(g.day_timer_ends_at).toISOString() } : null,
      now: new Date(g.now).toISOString(),
      playMode: g.play_mode,
      travellerCount: seatRows.filter(seat => seat.traveller_role && !seat.departed).length,
      ...(g.custom_role_ids ? { customRoleIds: g.custom_role_ids } : {}),
    },
    night: g.status === 'in_progress' ? await nightView(db, gameId) : null,
    day: await dayView(db, gameId),
    end: {
      ...(({ win, mayorHint }) => ({ suggestion: win, mayorHint }))(await winSuggestion(db, gameId)),
      result: g.status === 'ended' && g.winning_team ? { team: g.winning_team, reason: g.win_reason ?? 'other', notes: g.notes } : null,
    },
    seats: seatRows.filter(seat => !seat.departed).map(r => ({
      id: r.id, playerId: r.player_id, seatNumber: r.seat_number, displayName: r.display_name, released: r.released_at !== null,
      currentCharacterId: r.current_character_id, drunkShownCharacterId: r.drunk_shown_character_id,
      alignment: r.current_alignment, isAlive: r.is_alive, looksDead: r.looks_dead, ghostVoteUsed: r.ghost_vote_used, revealedRole: r.revealed_role,
      undoableDeathId: r.undoable_death_id, diesAnytime: r.current_character_id !== null && !!moduleFor(r.current_character_id).diesAnytime,
      ...(goodTwins.has(r.id) ? { goodTwin: goodTwins.get(r.id) } : {}),
      ...(r.traveller_role ? { travellerRole: r.traveller_role } : {}),
      ...(r.traveller_type ? { travellerType: r.traveller_type } : {}),
      ...(truthful.has(r.id) ? { baristaTruth: true } : {}),
      ...grants.get(r.id),
    })),
    ...(departedSeats.length ? { departedSeats } : {}),
    ...(storytellerRulings ? { storytellerRulings } : {}),
    ...(uses ? { travellerUses: uses } : {}),
    ...(g.setup_draft ? { setupDraft: g.setup_draft } : {}),
    setup: s
      ? {
          bluffs: [s.demon_bluff_1, s.demon_bluff_2, s.demon_bluff_3],
          redHerringSeatId: seatRows.find(r => r.player_id === s.red_herring_player_id)?.id ?? null,
          drunkShownCharacterId: s.drunk_shown_character_id,
          baronInPlay: s.baron_in_play,
        }
      : null,
    characters: charactersForScript(g.script_id, g.custom_role_ids).map(c => ({
      id: c.id, name: c.name, team: c.team, defaultAlignment: c.defaultAlignment, abilityText: c.abilityText,
    })),
  };
}
