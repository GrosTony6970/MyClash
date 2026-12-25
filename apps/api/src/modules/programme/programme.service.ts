import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  BlockDiagnostic,
  GenerateResult,
  ProgrammeBlock,
  ProgrammePlannerSheet,
  ProgrammeSuggestion,
  SuggestConfig,
} from '@myclash/types';
import { hasStartedStatus } from '@myclash/types';
import { hhmmToMinutes } from '@myclash/time';
import { SupabaseService } from '../supabase/supabase.service';
import { readEntrantCounts } from '../events/entrant-counts';
import { computeNeededMin, swissBoutCount } from './needed-minutes';
import { suggestStatsOf, type SuggestTournament } from './suggest-stats';
import { BLOCK_ROW_SELECT, blockOfRow, englishName } from './block-row';
import { blockReader } from './estimated-parts';
import { assertNamesItself } from './unnamed-bar';
import { ROUND_CODE_INPUTS, roundCodeOrNull } from '../matches/round-code.helper';
// Value import, not `import type` — `import type` erases the DI metadata.
import { OrganizationsService } from '../organizations/organizations.service';
import { MatchAlertRefresherService } from '../notifications/match-alert-refresher.service';
import { MatchPlacementService } from '../matches/match-placement.service';
import { boutStarted } from '../matches/bout-started';
import { MOVABLE_STATUSES } from '../matches/fought-match';
import { assertCanManageEvent, assertEventMember } from '../../common/auth/event-authz';
import { barDay, barInstant, readEventClock } from '../../common/event-clock';
import {
  hiddenTournamentIds,
  readableEvent,
  type PublicReader,
} from '../../common/auth/competition-visibility';
import { scheduleMatches, schedulerSides } from '../schedule/match-scheduler';
import { splitByDay, type HeldWindow } from '../schedule/held-windows';
import {
  feedersInBracket,
  roundSplit,
  type BracketCoords,
  type BracketShape,
} from '../schedule/bracket-feeders';
import type { PhaseConfig } from '../phases/bracket-refs';
import type { SideColumns } from '../matches/winner-columns';
import {
  embeddedOne,
  resolveMatchLengths,
  type Embedded,
  type MatchLengthInput,
} from '../schedule/match-lengths';
import {
  finalRoundsByPhase,
  isFinalsMatch,
  matchKind,
  plannedLengthOf,
  sheetLengthFor,
  sheetRestFor,
  type MatchKind,
} from '../schedule/planned-length';
import { readPartLices } from './part-lices';
import { readHeldBouts } from './held-bouts';
import { poolBottleneckMinutes } from './pool-bottleneck';
import { poolBarsAfter, poolRoundOverlapWarnings } from './pool-round-overlaps';
import {
  DAY_LAST_MIN,
  planBlockMove,
  planDayDelay,
  type MoveCandidateMatch,
  type MoveDayBlock,
  type PlannedMatchShift,
} from './block-move-plan';
// A pure zod schema (its only dependency is zod), so this is a plain file
// import and NOT a ProgrammeModule → SwissModule edge. SwissCoreModule imports
// ProgrammeModule, so a real module edge here would close a cycle.
import { parseSwissConfig } from '../swiss/dto/swiss-config.dto';

/** A client block id that can be a row's id; anything else gets a fresh one. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
import type {
  CreateBlockDto,
  ProgrammeConfigDto,
  SaveProgrammeDto,
  ScheduleGroupDto,
  UpdateBlockLabelDto,
} from './dto/programme.dto';
import { storedProgrammeConfigSchema } from './dto/programme.dto';
import { readProgrammeSheet } from './programme-sheet';
import { assertLicesBelongToEvent } from '../lices/lices-in-event';
import {
  assertMatchesBelongToEvent,
  assertTournamentsBelongToEvent,
  assertWorkshopsBelongToEvent,
} from '../events/in-event';
import { databaseFailed } from '../../common/database-failed';

/**
 * `HH:MM` for a minute-of-day, CLAMPED into the day.
 *
 * The clamp is not a style choice and cannot simply be removed:
 * `event_programme_blocks.start_time` and `end_time` are Postgres `TIME`
 * columns (migration 0028), which will not accept 24:30. A bar asked to land
 * past the end of the day has to become something, and 23:59 is what it
 * becomes.
 *
 * The name says so because a clamp is a silent lie by default. Four functions
 * call this, and they are NOT equally safe:
 *
 *   - `buildSuggestion` — safe to clamp. It returns a PROPOSAL and writes
 *     nothing; an over-long day shows its last bar pinned to 23:59, which is a
 *     fair way to say "this does not fit".
 *   - `moveBlock` and `applyDayShift` — cannot reach the clamp. `planTimeShift`
 *     refuses any shift that would carry a bar past `DAY_LAST_MIN` before
 *     either of them writes, which is exactly the property that refusal buys
 *     (see block-move-plan.ts, fault 2).
 *   - `generate` — CAN reach it, and this is the one that hurts. A clamped bar
 *     is written while the bouts inside it are placed by millisecond arithmetic
 *     and roll onto the next calendar day, so the bar and its fights disagree
 *     permanently. `generate` may not refuse the way a bar move does — it warns
 *     and continues on purpose, so one over-long block does not throw away a
 *     whole generated programme — so it warns about this instead. Silence was
 *     the actual defect; the clamp is the mechanism.
 */
function clampedMinToTime(min: number): string {
  const clamped = Math.max(0, Math.min(min, DAY_LAST_MIN));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** True when a minute-of-day has run off the end of the day and will be clamped. */
function crossesDayEnd(min: number): boolean {
  return min > DAY_LAST_MIN;
}

/** A block Suggest proposes: the fields it sets; the rest default in `push`. */
type SuggestedBlock = Omit<
  ProgrammeBlock,
  | 'id'
  | 'eventId'
  | 'sortOrder'
  | 'generatedAt'
  | 'colorHex'
  | 'competitionRound'
  | 'competitionRounds'
  | 'competitionName'
  | 'estimated'
  | 'nameKind'
> & {
  competitionRound?: number;
  competitionRounds?: number;
  competitionName?: string;
  estimated?: boolean;
  nameKind?: ProgrammeBlock['nameKind'];
};

/** A bracket (non-pool) match hydrated with its resolved bracket coordinates. */
interface BracketMatchRow {
  id: string;
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
  pool_id: string | null;
  pool_sort_order: number | null;
  match_number_label: string | null;
  phase_id: string;
  status: string;
  phase_type: string | null;
  bracket_round: number | null;
  bracket_position: number | null;
  /** A bracket bout only: the round split, and the bouts it waits for (`feedersInBracket`). */
  wb_rounds?: number | null;
  lb_rounds?: number | null;
  fed_by?: string[];
}

/** A Match as `resolveMatchLengths` needs it. */
interface LengthRow {
  id: string;
  phase_id: string;
  planned_duration_override_minutes: number | null;
}

function lengthInput(row: LengthRow): MatchLengthInput {
  return {
    id: row.id,
    phaseId: row.phase_id,
    plannedDurationOverrideMinutes: row.planned_duration_override_minutes,
  };
}

/**
 * How many bouts a programme write moved (0231). Anything but a number is a fault: read as 0, the
 * organiser is told nothing moved while the bouts did.
 */
function movedCount(answer: unknown, fn: string): number {
  if (typeof answer !== 'number') throw new Error(`${fn} answered no count of the bouts it moved`);
  return answer;
}

/**
 * Pick the scheduler affinity for a competition block. Pools stay strict
 * (whole pool on one lice). An elimination bracket with derivable slot
 * coordinates uses branch-aware grouping — each quarter-final sub-tree on one
 * lice for single-elim, the winners-bracket sub-trees for double-elim (its
 * losers bracket converges, since it consumes WB losers). Anything else
 * (swiss, no tree) falls back to greedy.
 */
export function decidePoolAffinity(input: {
  isPool: boolean;
  matches: Array<{
    bracket_round?: number | null;
    bracket_position?: number | null;
    phase_type?: string | null;
  }>;
}): 'strict' | 'off' | 'bracket-branch' {
  if (input.isPool) return 'strict';
  const hasTree = input.matches.some((m) => m.bracket_round != null && m.bracket_position != null);
  const allElim =
    input.matches.length > 0 &&
    input.matches.every((m) => m.phase_type === 'single_elim' || m.phase_type === 'double_elim');
  return hasTree && allElim ? 'bracket-branch' : 'off';
}

@Injectable()
export class ProgrammeService {
  /** Warns about an Event whose stored zone is not an IANA name (`readEventClock`). */
  private readonly logger = new Logger(ProgrammeService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    // Required, and ahead of the optional one below on purpose: an absent
    // placement service would let the re-fan write with no occupancy check and
    // no sign of it.
    private readonly placement: MatchPlacementService,
    /**
     * Five writes in this file move or clear a match's time, and every one of
     * them owes the queued "your fight starts soon" a refresh. Optional so the
     * unit tests that build this service by hand keep working; the module
     * provides it for real. `match-alert-coverage.test.ts` is what stops a
     * sixth write forgetting.
     */
    @Optional() private readonly matchAlerts?: MatchAlertRefresherService,
  ) {}

  /**
   * Every WRITE on this service asserts the caller's org role first. There was
   * no check at all before, on ten routes that all run as the BYPASSRLS
   * service role — including `DELETE /programme/full`, which unschedules every
   * match in the event. The two `@Public()` reads use `readableVisibility`
   * instead — a lower bar and a 404 rather than a 403.
   */
  private async assertWriter(eventId: string, userId: string): Promise<void> {
    await assertCanManageEvent({ supabase: this.supabase, orgs: this.orgs }, eventId, userId);
  }

  /** The calendar day of a bar's day index; a 400 when the index is not a number. */
  private dayOfBar(firstDay: string, dayIndex: number): string {
    const day = barDay(firstDay, dayIndex);
    if (!day) throw new BadRequestException(`Cannot place day ${dayIndex} of the Event`);
    return day;
  }

  /**
   * The read counterpart, for the two `@Public()` routes here: null for an unknown Event, a 404
   * for a hidden one, else the ids of the Tournaments hidden from the caller. The programme is
   * the shape of an Event, and neither an unannounced Event nor a draft Tournament should be
   * found in it by anyone but the Event's club and its active staff (rulings 81, 129).
   */
  private async readableVisibility(
    eventId: string,
    reader: PublicReader,
  ): Promise<{ hidden: Set<string> } | null> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const event = await readableEvent(deps, eventId, reader);
    return event ? { hidden: await hiddenTournamentIds(deps, event, reader) } : null;
  }

  /**
   * Refuse a bar that names another Event's Tournament or Workshop, before any
   * write. Nothing in the database ties a bar's ids to its Event. Generate reads a
   * bar's Tournament by id alone (`fetchCompetitionMatches`), so a foreign id made
   * it read another Event's bouts, and migration 0197 then refused their placement
   * partway through, after the earlier bars' bouts were written.
   */
  private async assertBarsBelongToEvent(
    eventId: string,
    bars: ReadonlyArray<{ competitionId?: string | null; workshopId?: string | null }>,
  ): Promise<void> {
    const db = this.supabase.service;
    await assertTournamentsBelongToEvent(
      db,
      eventId,
      bars.map((bar) => bar.competitionId),
    );
    await assertWorkshopsBelongToEvent(
      db,
      eventId,
      bars.map((bar) => bar.workshopId),
    );
  }

  // ── List ───────────────────────────────────────────────────────────────────

  /**
   * `@Public()`, but not unconditional: the programme is the shape of an event
   * that has not been announced yet. Gated on visibility, insiders exempt; a
   * hidden Tournament's bars are left out, as if it did not exist.
   */
  async listBlocks(eventId: string, reader: PublicReader): Promise<ProgrammeBlock[]> {
    const visibility = await this.readableVisibility(eventId, reader);
    if (!visibility) return [];
    return (await this.readBlocks(eventId)).filter(
      (block) => !block.competitionId || !visibility.hidden.has(block.competitionId),
    );
  }

  /** Every bar of the Event, in day and list order. No authorization: each caller decides. */
  private async readBlocks(eventId: string): Promise<ProgrammeBlock[]> {
    const { data, error } = await this.supabase.service
      .from('event_programme_blocks')
      .select(BLOCK_ROW_SELECT)
      .eq('event_id', eventId)
      .order('day_index', { ascending: true })
      .order('sort_order', { ascending: true });
    if (error) throw databaseFailed('the read of event_programme_blocks', error);
    const read = await blockReader(this.supabase.service, eventId);
    return (data ?? []).map((r) => read(r as Record<string, unknown>));
  }

  /**
   * The planner's own reads (ruling 166b), for a member of the Event's club: every bar, and the
   * sheet whole with the Event's Tournaments. The planner saves the programme and the sheet
   * whole, so it must not start from the public reads, which leave a draft Tournament out for a
   * stranger and take an expired login for one. Here an expired login is a 401, on which the
   * client renews it and asks again before the planner sees anything.
   */
  async getPlannerBlocks(eventId: string, userId: string): Promise<ProgrammeBlock[]> {
    await assertEventMember({ supabase: this.supabase, orgs: this.orgs }, eventId, userId);
    return this.readBlocks(eventId);
  }

  /** See `getPlannerBlocks`. */
  async getPlannerSheet(eventId: string, userId: string): Promise<ProgrammePlannerSheet> {
    await assertEventMember({ supabase: this.supabase, orgs: this.orgs }, eventId, userId);
    const [sheet, tournaments] = await Promise.all([
      readProgrammeSheet(this.supabase.service, eventId),
      this.readTournamentNames(eventId),
    ]);
    return { sheet, tournaments };
  }

  private async readTournamentNames(
    eventId: string,
  ): Promise<ProgrammePlannerSheet['tournaments']> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, name')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true });
    if (error) throw new Error(`tournaments read failed: ${error.message}`);
    return ((data ?? []) as Array<{ id: string; name: string }>).map(({ id, name }) => ({
      id,
      name,
    }));
  }

  // ── The planner sheet ──────────────────────────────────────────────────────

  /**
   * The Event's planner sheet (ADR-018). Anyone who can see the Event may read
   * it, signed in or not (ruling 85), behind the same visibility gate as the
   * bars; the route is `@Public()` like the programme list. A hidden Tournament's
   * row of lengths is left out, like its bars.
   * `readProgrammeSheet` says how a stored sheet is read.
   */
  async getConfig(eventId: string, reader: PublicReader): Promise<SuggestConfig> {
    const visibility = await this.readableVisibility(eventId, reader);
    const sheet = await readProgrammeSheet(this.supabase.service, eventId);
    if (!visibility) return sheet;
    const tournaments = sheet.tournaments.filter((row) => !visibility.hidden.has(row.tournamentId));
    return { ...sheet, tournaments };
  }

  /**
   * Store the sheet whole, one row per Event. Only the organiser's team may, and
   * a row of lengths may name only one of this Event's Tournaments.
   *
   * THE RACE, named: the planner drops rows for Tournaments it did not load
   * (`keepLiveRows`), but a Tournament deleted while the planner is open is still
   * in its list, so the next save names it and is refused. Reloading the planner
   * drops the row. The refusal is the operator's ruling (2026-09-15).
   */
  async putConfig(
    eventId: string,
    dto: ProgrammeConfigDto,
    userId: string,
  ): Promise<SuggestConfig> {
    await this.assertWriter(eventId, userId);
    const tournamentIds = dto.tournaments.map((row) => row.tournamentId);
    await assertTournamentsBelongToEvent(this.supabase.service, eventId, tournamentIds);
    const { data, error } = await this.supabase.service
      .from('event_programme_configs')
      .upsert(
        { event_id: eventId, config_json: dto, updated_at: new Date().toISOString() },
        { onConflict: 'event_id' },
      )
      .select('config_json')
      .single();
    if (error) throw databaseFailed('the write of event_programme_configs', error);
    return storedProgrammeConfigSchema.parse((data as { config_json: unknown }).config_json);
  }

  // ── Save (bulk replace) ────────────────────────────────────────────────────

  /**
   * One programme block as a DB row. Any id that is not a UUID is treated as
   * new and given one here — see `saveBlocks` for why rejecting it would be
   * worse — and so is the id of another Event's bar. Every row carries an `id` key because PostgREST refuses a bulk
   * write whose objects have differing keys.
   */
  private toBlockRow(
    eventId: string,
    b: SaveProgrammeDto['blocks'][number],
    sortOrder: number,
    stored: { rounds: ReadonlyMap<string, number>; foreign: ReadonlySet<string> },
  ): Record<string, unknown> {
    const id = b.id.toLowerCase();
    const storedRound = b.competitionPhase === 'pool' ? stored.rounds.get(id) : undefined;
    return {
      id: UUID_RE.test(id) && !stored.foreign.has(id) ? id : randomUUID(),
      event_id: eventId,
      day_index: b.dayIndex,
      sort_order: sortOrder,
      block_type: b.blockType,
      label: b.label ?? null,
      name_kind: b.nameKind ?? null,
      competition_id: b.competitionId ?? null,
      competition_phase: b.competitionPhase ?? null,
      // Left out, a Pools bar keeps the round it has (a page opened before the rounds); any other
      // bar is round 1, and so is a new one.
      competition_round: b.competitionRound ?? storedRound ?? 1,
      workshop_id: b.workshopId ?? null,
      lice_count: b.liceCount,
      start_time: b.startTime,
      end_time: b.endTime,
      color_hex: b.colorHex ?? null,
    };
  }

  /**
   * What is stored under the ids a save names: the pool round of each bar of this Event (0314), and
   * the ids that are another Event's bars.
   */
  private async storedBars(
    eventId: string,
    blocks: SaveProgrammeDto['blocks'],
  ): Promise<{ rounds: Map<string, number>; foreign: Set<string> }> {
    const ids = blocks.map((b) => b.id.toLowerCase()).filter((id) => UUID_RE.test(id));
    if (ids.length === 0) return { rounds: new Map(), foreign: new Set() };
    const { data, error } = await this.supabase.service
      .from('event_programme_blocks')
      .select('id, event_id, competition_round')
      .in('id', ids);
    if (error) throw databaseFailed('the read of event_programme_blocks', error);
    const rows = (data ?? []) as Array<{
      id: string;
      event_id: string;
      competition_round: number | null;
    }>;
    const own = rows.filter((row) => row.event_id === eventId);
    return {
      rounds: new Map(own.map((row) => [row.id, row.competition_round ?? 1])),
      foreign: new Set(rows.filter((row) => row.event_id !== eventId).map((row) => row.id)),
    };
  }

  /**
   * Replace an event's programme.
   *
   * WRITE ORDER IS LOAD-BEARING. This used to DELETE every block for the event
   * and then INSERT the new set, with nothing transactional between them — so
   * any insert failure left the event with ZERO blocks and answered 400. The
   * programme was simply gone, and `PUT /programme` is what the planner calls
   * on every save.
   *
   * The failure was reachable, not theoretical. The client mints a block id
   * with `crypto.randomUUID()` and falls back to `tmp-${Date.now()}-…` when
   * that is unavailable — which is precisely what happens on a NON-SECURE
   * origin. The old guard only skipped ids beginning `new-`, a sentinel
   * nothing mints any more, so a `tmp-` id went straight into a `uuid` column,
   * the insert failed on the cast, and the day plan was destroyed by a save.
   *
   * So: any id that is not a UUID is treated as "new" and given one here
   * rather than rejected, because the client only produces one when the
   * browser could not. The upsert is by id alone, so the id of another Event's
   * bar is not used either: that bar stays where it is, and this one is new.
   * Every row then carries an `id` key — PostgREST rejects
   * a bulk insert whose objects have differing keys — and the upsert-then-prune
   * order means a refusal leaves the previous programme untouched.
   */
  async saveBlocks(
    eventId: string,
    dto: SaveProgrammeDto,
    userId: string,
  ): Promise<ProgrammeBlock[]> {
    await this.assertWriter(eventId, userId);
    this.validateBlocks(dto.blocks);
    await this.assertBarsBelongToEvent(eventId, dto.blocks);

    if (dto.blocks.length === 0) {
      const { error: delError } = await this.supabase.service
        .from('event_programme_blocks')
        .delete()
        .eq('event_id', eventId);
      if (delError) throw databaseFailed('the write of event_programme_blocks', delError);
      return [];
    }

    const stored = await this.storedBars(eventId, dto.blocks);
    const inserts = dto.blocks.map((b, i) => this.toBlockRow(eventId, b, i, stored));

    const { data, error } = await this.supabase.service
      .from('event_programme_blocks')
      .upsert(inserts, { onConflict: 'id' })
      .select(BLOCK_ROW_SELECT);
    if (error) throw databaseFailed('the write of event_programme_blocks', error);

    // Only now drop what the new programme replaced. Reached solely on a
    // successful upsert, so there is no window in which the event has no
    // programme at all.
    const keptIds = inserts.map((row) => row.id);
    const { error: pruneError } = await this.supabase.service
      .from('event_programme_blocks')
      .delete()
      .eq('event_id', eventId)
      .not('id', 'in', `(${keptIds.join(',')})`);
    if (pruneError) throw databaseFailed('the write of event_programme_blocks', pruneError);

    const read = await blockReader(this.supabase.service, eventId);
    return (data ?? []).map((r) => read(r as Record<string, unknown>));
  }

  // ── Reset everything ───────────────────────────────────────────────────────

  /**
   * Nuclear schedule reset. Drops every programme block AND clears
   * `scheduled_at` / `lice_id` on every match across the event's
   * tournaments. The tournaments / pools / brackets themselves stay
   * — only their time + lice assignments are erased.
   *
   * A bout that has started keeps its place (ADR-020); a voided one is
   * cleared with those that wait. The write asks the status itself, so a
   * bout that starts meanwhile is left alone.
   *
   * Designed to back the operator's "Reset" button on the programme
   * tab. Two sequential ops; if the matches update fails the
   * programme has already been deleted, which is acceptable (the
   * operator is asking to wipe state anyway).
   */
  async resetAll(
    eventId: string,
    userId: string,
  ): Promise<{ programmeDeleted: number; matchesCleared: number }> {
    await this.assertWriter(eventId, userId);
    // 1. Drop every programme block.
    const { data: deletedBlocks, error: progErr } = await this.supabase.service
      .from('event_programme_blocks')
      .delete()
      .eq('event_id', eventId)
      .select('id');
    if (progErr) throw databaseFailed('the write of event_programme_blocks', progErr);

    // 2. Resolve every match in the event's tournaments and null
    //    out the schedule fields. PostgREST can't span the
    //    tournaments → phases → matches join in a single UPDATE,
    //    so fan-out: tournament_ids → phase_ids → match update.
    const { data: tournaments, error: tErr } = await this.supabase.service
      .from('tournaments')
      .select('id')
      .eq('event_id', eventId);
    if (tErr) throw databaseFailed('the read of tournaments', tErr);
    const tournamentIds = (tournaments ?? []).map((t) => (t as { id: string }).id);

    let matchesCleared = 0;
    if (tournamentIds.length > 0) {
      const { data: phases, error: phErr } = await this.supabase.service
        .from('phases')
        .select('id')
        .in('tournament_id', tournamentIds);
      if (phErr) throw databaseFailed('the read of phases', phErr);
      const phaseIds = (phases ?? []).map((p) => (p as { id: string }).id);

      if (phaseIds.length > 0) {
        const { data: cleared, error: mErr } = await this.supabase.service
          .from('matches')
          .update({ scheduled_at: null, lice_id: null })
          .in('phase_id', phaseIds)
          .in('status', [...MOVABLE_STATUSES])
          .select('id');
        if (mErr) throw databaseFailed('the write of matches', mErr);
        matchesCleared = (cleared ?? []).length;
        await this.matchAlerts?.refresh(
          ((cleared ?? []) as Array<{ id: string }>).map((row) => row.id),
        );
      }
    }

    return { programmeDeleted: (deletedBlocks ?? []).length, matchesCleared };
  }

  // ── Suggest ────────────────────────────────────────────────────────────────

  async suggest(
    eventId: string,
    dto: ProgrammeConfigDto,
    userId: string,
  ): Promise<ProgrammeSuggestion> {
    await this.assertWriter(eventId, userId);
    // The body IS the sheet (one schema), so it passes through whole. A field
    // copied by hand here once dropped the Swiss length on the floor.
    return this.buildSuggestion(eventId, dto);
  }

  private async buildSuggestion(eventId: string, cfg: SuggestConfig): Promise<ProgrammeSuggestion> {
    // Load tournaments: their cap, kind, status and format size the estimate of the parts not
    // drawn yet (S4, ruling 74). A failed read is a fault, never an empty Suggest.
    const { data: tournamentsData, error: tournamentsError } = await this.supabase.service
      .from('tournaments')
      .select('id, name, status, max_participants, entrant_kind, format_json')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true });
    if (tournamentsError) throw databaseFailed('the read of tournaments', tournamentsError);
    const tournaments = (tournamentsData ?? []) as SuggestTournament[];
    // Each part is sized on the pistes Generate lays it on: its phase's venue, or every Lice of
    // the Event (ADR-021). The sheet carries no piste count.
    const pistes = await readPartLices(
      this.supabase.service,
      eventId,
      tournaments.map((t) => t.id),
    );

    // Each Tournament's parts: those with bouts as they are, the others estimated.
    const { stats: tournamentStats, warnings: tournamentWarnings } = await suggestStatsOf(
      {
        db: this.supabase.service,
        bracketCounts: (id) => this.bracketCounts(id),
        swissCount: (phases) => this.estimateSwissMatchCount(phases),
      },
      tournaments,
      await readEntrantCounts(this.supabase.service, tournaments),
    );

    // Workshops are scheduled on the dedicated workshop board, not the event
    // programme — the generator no longer emits workshop blocks/sessions.

    // Build blocks with simple sequential placement
    const blocks: ProgrammeBlock[] = [];
    const warnings: Array<{
      blockId: string;
      message: string;
      suggestedEndTime: string;
      overflowMinutes: number;
    }> = [];
    let cursor = hhmmToMinutes(cfg.dayStartTime);
    const dayEndMin = hhmmToMinutes(cfg.dayEndTime);
    const middayStartMin = hhmmToMinutes(cfg.middayBreakStart);
    const middayEndMin = middayStartMin + cfg.middayBreakMinutes;
    let dayIndex = 0;
    let sortOrder = 0;
    let middayInserted = false;

    const push = (partial: SuggestedBlock, neededMin = 0): void => {
      // A zero-minute break or admin bar means "none". The programme save
      // refuses a bar that ends where it starts, and the sheet keeps the 0, so
      // proposing one would fail every Suggest until the 0 was changed.
      if (partial.blockType !== 'competition' && partial.startTime === partial.endTime) return;
      const b: ProgrammeBlock = {
        id: `new-${sortOrder}`,
        eventId,
        sortOrder: sortOrder++,
        colorHex: null,
        generatedAt: null,
        competitionRound: 1,
        competitionRounds: 1,
        competitionName: null,
        nameKind: null,
        // A competition block says whether its part is drawn (ruling 75); a bar never is estimated.
        estimated: false,
        ...partial,
      };
      blocks.push(b);
      if (neededMin > 0) {
        const allocated = hhmmToMinutes(partial.endTime) - hhmmToMinutes(partial.startTime);
        if (allocated < neededMin) {
          const overflow = Math.ceil(neededMin - allocated);
          warnings.push({
            blockId: b.id,
            message: `Needs ${overflow} more minutes`,
            suggestedEndTime: clampedMinToTime(
              hhmmToMinutes(partial.startTime) + Math.ceil(neededMin),
            ),
            overflowMinutes: overflow,
          });
        }
      }
    };

    const advance = (min: number): void => {
      cursor += min;
      if (cursor >= dayEndMin) {
        dayIndex++;
        cursor = hhmmToMinutes(cfg.dayStartTime);
        middayInserted = false;
      }
    };

    const maybeInsertMidday = (): void => {
      if (!middayInserted && cursor >= middayStartMin) {
        const duration = middayEndMin - middayStartMin;
        const end = Math.min(cursor + duration, dayEndMin);
        push({
          dayIndex,
          blockType: 'break',
          label: null,
          nameKind: 'lunch',
          competitionId: null,
          competitionPhase: null,
          workshopId: null,
          liceCount: 0,
          startTime: clampedMinToTime(cursor),
          endTime: clampedMinToTime(end),
        });
        cursor = end;
        middayInserted = true;
      }
    };

    // Admin blocks (day 1 only)
    const regMin = cfg.arrivalAndGearCheckMinutes;
    push({
      dayIndex: 0,
      blockType: 'admin',
      label: null,
      nameKind: 'registration',
      competitionId: null,
      competitionPhase: null,
      workshopId: null,
      liceCount: 0,
      startTime: clampedMinToTime(cursor),
      endTime: clampedMinToTime(cursor + regMin),
    });
    advance(regMin);

    push({
      dayIndex: 0,
      blockType: 'admin',
      label: null,
      nameKind: 'referee_meeting',
      competitionId: null,
      competitionPhase: null,
      workshopId: null,
      liceCount: 0,
      startTime: clampedMinToTime(cursor),
      endTime: clampedMinToTime(cursor + cfg.refereeMeetingDurationMinutes),
    });
    advance(cfg.refereeMeetingDurationMinutes);

    // Pool sessions: one bar per pool round, round 2 after round 1 (S2 part 2).
    for (const { t, round, perPoolCounts, drawn } of tournamentStats.flatMap((t) =>
      t.poolRounds.map((r) => ({ t, ...r })),
    )) {
      maybeInsertMidday();
      const poolMin = sheetLengthFor('pool', cfg, t.id);
      // Pools run strict one-per-lice, so wall-clock = the busiest lice, not
      // ceil(total / lices), with each Pool's mid-Pool rest as Generate lays it.
      // liceCount reflects the lices actually occupied.
      const { minutes: neededMin, licesUsed } = poolBottleneckMinutes(
        perPoolCounts,
        pistes.sizedOn(t.id, 'pool', round),
        poolMin,
        cfg.matchGapSeconds,
        sheetRestFor(cfg, t.id),
      );
      const alloc = Math.min(Math.ceil(neededMin), dayEndMin - cursor);
      push(
        {
          dayIndex,
          blockType: 'competition',
          // The bar's own name, as the planner stores it: "— Pools" for one round.
          label: null,
          competitionId: t.id,
          competitionName: t.name,
          competitionPhase: 'pool',
          competitionRound: round,
          // Round 1 of two says "round 1": the format's count, as the block read back gives it.
          competitionRounds: t.poolRoundCount,
          estimated: !drawn,
          workshopId: null,
          liceCount: Math.max(1, licesUsed),
          startTime: clampedMinToTime(cursor),
          endTime: clampedMinToTime(cursor + alloc),
        },
        neededMin,
      );
      advance(Math.ceil(neededMin));
      // Break after pool
      push({
        dayIndex,
        blockType: 'break',
        label: null,
        nameKind: 'break',
        competitionId: null,
        competitionPhase: null,
        workshopId: null,
        liceCount: 0,
        startTime: clampedMinToTime(cursor),
        endTime: clampedMinToTime(cursor + cfg.breakBetweenSessionsMinutes),
      });
      advance(cfg.breakBetweenSessionsMinutes);
    }

    // Bracket sessions — elimination rounds run at the elimination duration;
    // the final round (gold + bronze) is carved into its own Finals block at
    // the finals duration so it can be scheduled at its longer clock length.
    const pushBracketBlock = (
      t: (typeof tournamentStats)[number],
      matchCount: number,
      durationMin: number,
      phase: 'bracket' | 'finals',
    ): void => {
      if (matchCount === 0) return;
      maybeInsertMidday();
      const lices = pistes.sizedOn(t.id, phase, 1);
      const neededMin = computeNeededMin(matchCount, lices, durationMin, cfg.matchGapSeconds);
      const alloc = Math.min(Math.ceil(neededMin), dayEndMin - cursor);
      push(
        {
          dayIndex,
          blockType: 'competition',
          label: null,
          competitionId: t.id,
          competitionName: t.name,
          competitionPhase: phase,
          estimated: !t.bracketDrawn,
          workshopId: null,
          liceCount: lices,
          startTime: clampedMinToTime(cursor),
          endTime: clampedMinToTime(cursor + alloc),
        },
        neededMin,
      );
      advance(Math.ceil(neededMin));
    };

    // Swiss sessions — one block per tournament, reserving the WHOLE phase up
    // front (decision 7). Rounds are placed into it as they are paired.
    for (const t of tournamentStats) {
      if (t.swissMatchCount === 0) continue;
      maybeInsertMidday();
      const swissMin = sheetLengthFor('swiss', cfg, t.id);
      const lices = pistes.sizedOn(t.id, 'swiss', 1);
      const neededMin = computeNeededMin(t.swissMatchCount, lices, swissMin, cfg.matchGapSeconds);
      const alloc = Math.min(Math.ceil(neededMin), dayEndMin - cursor);
      push(
        {
          dayIndex,
          blockType: 'competition',
          label: null,
          competitionId: t.id,
          competitionName: t.name,
          competitionPhase: 'swiss',
          estimated: !t.swissDrawn,
          workshopId: null,
          // A Swiss round spreads ACROSS pistes (no pool affinity), so the
          // block claims every piste of its part rather than one per group.
          liceCount: lices,
          startTime: clampedMinToTime(cursor),
          endTime: clampedMinToTime(cursor + alloc),
        },
        neededMin,
      );
      advance(Math.ceil(neededMin));
      push({
        dayIndex,
        blockType: 'break',
        label: null,
        nameKind: 'break',
        competitionId: null,
        competitionPhase: null,
        workshopId: null,
        liceCount: 0,
        startTime: clampedMinToTime(cursor),
        endTime: clampedMinToTime(cursor + cfg.breakBetweenSessionsMinutes),
      });
      advance(cfg.breakBetweenSessionsMinutes);
    }

    for (const t of tournamentStats) {
      if (t.bracketMatchCount === 0) continue;
      const eliminationMatchCount = t.bracketMatchCount - t.finalsMatchCount;
      pushBracketBlock(
        t,
        eliminationMatchCount,
        sheetLengthFor('elimination', cfg, t.id),
        'bracket',
      );
      pushBracketBlock(t, t.finalsMatchCount, sheetLengthFor('finals', cfg, t.id), 'finals');
    }

    return { blocks, warnings, tournamentWarnings };
  }

  // ── Generate ───────────────────────────────────────────────────────────────

  async generate(
    eventId: string,
    opts: { dayIndices?: number[] } | undefined,
    userId: string,
  ): Promise<GenerateResult> {
    await this.assertWriter(eventId, userId);
    // When dayIndices is provided, only (re)generate those days — other
    // days' blocks/matches are left untouched.
    const dayFilter =
      opts?.dayIndices && opts.dayIndices.length > 0 ? new Set(opts.dayIndices) : null;
    // Every bout is spaced at the sheet's length for its kind, with the sheet's
    // gap and rest (ADR-018). The bars carry no numbers.
    const sheet = await readProgrammeSheet(this.supabase.service, eventId);
    const { data: blocksData, error: blocksErr } = await this.supabase.service
      .from('event_programme_blocks')
      .select(BLOCK_ROW_SELECT)
      .eq('event_id', eventId)
      .order('day_index', { ascending: true })
      .order('sort_order', { ascending: true });
    if (blocksErr) throw databaseFailed('the read of event_programme_blocks', blocksErr);

    // The bars' "HH:MM" are on the Event's clock, never the server's (ruling 411).
    const { firstDay, zone } = await readEventClock(this.supabase.service, eventId, this.logger);

    // Each competition bar lands on its part's pistes: its phase's venue (a pool block on that
    // round's Pools venue, a Swiss block on the Swiss venue, a bracket or Finals block on the
    // Bracket venue), or every Lice of the Event. Suggest sizes the bars on the same pistes.
    const competitionTournamentIds = [
      ...new Set(
        (blocksData ?? [])
          .filter(
            (b) =>
              (b as Record<string, unknown>)['block_type'] === 'competition' &&
              (b as Record<string, unknown>)['competition_id'],
          )
          .map((b) => String((b as Record<string, unknown>)['competition_id'])),
      ),
    ];
    const pistes = await readPartLices(this.supabase.service, eventId, competitionTournamentIds);
    const allLices = pistes.all;

    // Fail loud when the event has any competition block but no lices
    // configured. Without this the per-block loop below silently
    // `continue`s and the operator sees a green "Generated 0 matches"
    // banner with no clue why the grid stays empty.
    const hasCompetitionBlock = (blocksData ?? []).some(
      (b) => (b as Record<string, unknown>)['block_type'] === 'competition',
    );
    if (hasCompetitionBlock && allLices.length === 0) {
      throw new BadRequestException(
        'Event has no lices configured. Add at least one lice in Event setup before generating the grid.',
      );
    }

    // Tournaments that have a dedicated `finals` competition block. Only for
    // these does a `bracket` block hand its final round off to the finals block;
    // a legacy programme with a lone `bracket` block (pre per-phase durations)
    // keeps every bracket match so the final round is still scheduled, not
    // orphaned. Freshly-suggested programmes always have both blocks.
    const tournamentsWithFinalsBlock = new Set(
      (blocksData ?? [])
        .filter(
          (b) =>
            (b as Record<string, unknown>)['block_type'] === 'competition' &&
            (b as Record<string, unknown>)['competition_phase'] === 'finals' &&
            (b as Record<string, unknown>)['competition_id'],
        )
        .map((b) => String((b as Record<string, unknown>)['competition_id'])),
    );

    let matchesScheduled = 0;
    // Workshops are no longer scheduled by the programme generator (own board).
    const workshopSessionsCreated = 0;
    const warnings: Array<{
      blockId: string;
      message: string;
      suggestedEndTime: string;
      overflowMinutes: number;
    }> = [];
    const blockDiagnostics: BlockDiagnostic[] = [];
    // Sequential, no-overlap pack: sweep each day's blocks in (day, sort_order)
    // order with a running cursor (minutes-of-day). Every block starts no
    // earlier than the previous one ends, so competition runs land after the
    // admin/break blocks above them and any block below a long run cascades
    // later. Blocks only ever move later, never earlier; operator gaps
    // (storedStart > cursor) are preserved. Competition durations come from the
    // realized schedule, so the cursor reflects how long pools actually run.
    const cursorByDay: Record<number, number> = {};
    // The times each bar was rewritten to, from what its bouts realized.
    const realizedTimes = new Map<string, { start: string; end: string }>();
    // The bouts laid on a later day than their bar's, with a Pool that went on there: a later bar
    // lays nothing over them.
    const laidLater = new Map<string, HeldWindow>();
    // Each Tournament's bouts in the bars done: its next part starts after them, since its Fighters
    // come from there.
    const boutsBefore = new Map<string, Map<string, HeldWindow>>();

    for (const rawBlock of blocksData ?? []) {
      // Placed, never answered (Generate answers counts): its "estimated" mark is not read here.
      const block = blockOfRow(rawBlock as Record<string, unknown>, false);
      if (dayFilter && !dayFilter.has(block.dayIndex)) continue;

      const storedStartMin = hhmmToMinutes(block.startTime);
      const storedDurationMin = Math.max(0, hhmmToMinutes(block.endTime) - storedStartMin);
      const prevEnd = cursorByDay[block.dayIndex];
      const effStartMin = prevEnd == null ? storedStartMin : Math.max(storedStartMin, prevEnd);
      const allocatedEndMin = effStartMin + storedDurationMin;

      if (block.blockType === 'competition' && block.competitionId) {
        // Anchor the run at the swept start (not the stored start) so it begins
        // after whatever precedes it on the day. The end is the allocated
        // window (stored duration shifted to the swept start) — only used for
        // the advisory overflow warning; the real end is the realized one.
        // A real day and a minute ≥ 0 always place: the `!` narrows, it hides no case.
        const day = this.dayOfBar(firstDay, block.dayIndex);
        const blockStartIso = barInstant(day, effStartMin, zone)!;
        const blockEndDt = new Date(barInstant(day, allocatedEndMin, zone)!);

        // A voided bout is not laid, and holds no piste.
        const matches = (
          await this.fetchCompetitionMatches(block.competitionId, block.competitionPhase, {
            splitFinals: tournamentsWithFinalsBlock.has(block.competitionId),
            // A Pools bar places its own round's bouts (0314).
            poolRound: block.competitionRound,
          })
        ).filter((m) => m.status !== 'voided');
        // A block with no phase is a bracket's, as it always read.
        const blockLices = pistes
          .of(block.competitionId, block.competitionPhase ?? 'bracket', block.competitionRound)
          .slice(0, block.liceCount);
        if (matches.length === 0) {
          // Most often: the operator added a Pools block before
          // running the pool draw, so the `matches` table has no rows
          // for this tournament yet. Surface it explicitly so they
          // know which block to fix.
          warnings.push({
            blockId: block.id,
            message: `No matches to schedule for "${englishName(block)}" — has the draw been run?`,
            suggestedEndTime: block.endTime,
            overflowMinutes: 0,
          });
          blockDiagnostics.push({
            blockId: block.id,
            blockLabel: englishName(block),
            blockType: block.blockType,
            fetchedMatches: 0,
            scheduledMatches: 0,
            startedMatches: 0,
            pinnedMatches: 0,
            licesAvailable: blockLices.length,
          });
          // Empty block (no draw yet): place nothing, but keep its nominal
          // slot so later blocks don't slide up over where the operator put it.
          cursorByDay[block.dayIndex] = allocatedEndMin;
          continue;
        }
        // The bouts that have started, and those placed by hand, stay where they are; the others are
        // laid around them (ADR-020). Read after this bar's bouts, so one that started in between is
        // in it.
        const heldBouts = await readHeldBouts(
          this.supabase.service,
          eventId,
          allLices.map((l) => l.id),
          sheet,
        );
        const heldById = new Map(heldBouts.map((window) => [window.matchId, window]));
        const heldHere = matches.flatMap((m) => heldById.get(m.id) ?? []);
        const started = heldHere.filter((window) => !window.pinned);
        const pinnedMatches = heldHere.length - started.length;
        const waiting = matches.filter((m) => m.status === 'scheduled');
        // A bout fought with no time or piste holds none, and takes no part in the run.
        const inRun = matches.filter((m) => m.status === 'scheduled' || heldById.has(m.id));
        const startedMatches = matches.length - waiting.length;
        const toLay = waiting.length - pinnedMatches;
        const tournamentId = block.competitionId;
        // Two bars can hold one part: the second lays its bouts again, and does not wait for them.
        const ofOtherBars = ({ matchId }: HeldWindow) => !inRun.some((m) => m.id === matchId);
        const before = boutsBefore.get(tournamentId) ?? new Map<string, HeldWindow>();
        boutsBefore.set(tournamentId, before);
        const runStartMs = Math.max(
          Date.parse(blockStartIso),
          ...[...before.values()].filter(ofOtherBars).map((bout) => bout.endMs),
        );
        for (const bout of heldHere) before.set(bout.matchId, bout);
        if (toLay === 0) {
          // Nothing to lay: the bar stays where it is.
          blockDiagnostics.push({
            blockId: block.id,
            blockLabel: englishName(block),
            blockType: block.blockType,
            fetchedMatches: matches.length,
            scheduledMatches: 0,
            startedMatches,
            pinnedMatches,
            licesAvailable: blockLices.length,
          });
          cursorByDay[block.dayIndex] = Math.max(prevEnd ?? 0, storedStartMin + storedDurationMin);
          continue;
        }
        if (blockLices.length === 0) {
          // block.liceCount is 0 even though the event does have lices, or
          // the part's venue has none — logged so the operator sees it.
          blockDiagnostics.push({
            blockId: block.id,
            blockLabel: englishName(block),
            blockType: block.blockType,
            fetchedMatches: matches.length,
            scheduledMatches: 0,
            startedMatches,
            pinnedMatches,
            licesAvailable: 0,
          });
          cursorByDay[block.dayIndex] = allocatedEndMin;
          continue;
        }

        const poolAffinity = decidePoolAffinity({
          isPool: block.competitionPhase === 'pool',
          matches,
        });
        const result = scheduleMatches(
          inRun.map((m) => ({
            id: m.id,
            ...schedulerSides(m),
            // By the Match's own kind, not the bar's: a lone bracket bar holds
            // the final too, and the final runs at the finals length.
            estimatedDurationMinutes: sheetLengthFor(m.kind, sheet, tournamentId),
            poolId: m.pool_id,
            poolSortOrder: m.pool_sort_order,
            matchNumberLabel: m.match_number_label,
            bracketRound: m.bracket_round,
            bracketPosition: m.bracket_position,
            wbRounds: m.wb_rounds,
            lbRounds: m.lb_rounds,
            fedBy: m.fed_by,
          })),
          blockLices.map((l) => ({ id: l.id, name: l.name, sortOrder: l.sort_order })),
          {
            startTime: new Date(runStartMs).toISOString(),
            transitionMinutes: sheet.matchGapSeconds / 60,
            // The bar's own Tournament, as its lengths are read above.
            midRestMinutes: sheetRestFor(sheet, tournamentId),
            // Pools stay on one lice; single-elim brackets use branch-aware
            // grouping; anything else is greedy.
            poolAffinity,
            held: [...heldBouts, ...[...laidLater.values()].filter(ofOtherBars)],
          },
        );

        const laid = result.scheduledMatches.map((sm) => ({
          matchId: sm.matchId,
          liceId: sm.liceId,
          startMs: Date.parse(sm.scheduledAt),
          endMs: Date.parse(sm.estimatedEndAt),
        }));
        for (const bout of laid) before.set(bout.matchId, bout);
        const nextDayMs = Date.parse(barInstant(day, DAY_LAST_MIN + 1, zone)!);
        const { ofBar, later } = splitByDay(laid, nextDayMs, [
          runStartMs,
          ...heldHere.map((bout) => bout.startMs),
        ]);
        for (const bout of later) laidLater.set(bout.matchId, bout);
        if (ofBar.length > 0) {
          // The bout that ends last, not the last one placed: the pistes run side by side.
          const lastEnd = Math.max(...ofBar.map((bout) => bout.endMs));
          if (lastEnd > blockEndDt.getTime()) {
            const overflowMin = Math.ceil((lastEnd - blockEndDt.getTime()) / 60000);
            const suggestedEndMin = allocatedEndMin + overflowMin;
            warnings.push({
              blockId: block.id,
              // The suggestion is clamped when it runs past the day, and a bare
              // "23:59" would read as a fix that clears the overflow when it
              // does not — the block would still be short by whatever fell off
              // the end. The message says which of the two it is.
              message: crossesDayEnd(suggestedEndMin)
                ? `Schedule overflows by ${overflowMin} minutes and runs past the end of the day — it cannot fit here`
                : `Schedule overflows by ${overflowMin} minutes`,
              suggestedEndTime: clampedMinToTime(suggestedEndMin),
              overflowMinutes: overflowMin,
            });
          }
        }

        // One round trip for the whole block, a write that only moves bouts that exist (0231): a
        // bout deleted since the read is not made again, and the count is what the database moved.
        // It also clears a typed override on every bout it re-places: the sheet wins when a day is
        // generated again (ADR-018).
        const matchesPayload = result.scheduledMatches.map((sm) => ({
          id: sm.matchId,
          scheduled_at: sm.scheduledAt,
          lice_id: sm.liceId,
        }));
        const { data: moved, error: matchesErr } = await this.supabase.service.rpc(
          'programme_place_bouts',
          { p_rows: matchesPayload },
        );
        if (matchesErr) throw databaseFailed('the call of programme_place_bouts', matchesErr);
        const persistedCount = movedCount(moved, 'programme_place_bouts');
        matchesScheduled += persistedCount;
        // Regenerating a block retimes every bout in it — several hundred on a
        // large phase. This is the write the bulk scheduler exists for.
        await this.matchAlerts?.refresh(matchesPayload.map((row) => row.id));

        // Realized-window sync: the scheduler may run a phase far longer than
        // the planner's estimate (strict pools serialize on one lice). Rewrite
        // the competition block's start_time (the swept start) + end_time +
        // lice_count from what actually landed so the sidebar mirrors the grid,
        // and advance the day cursor so the next block packs after this run.
        if (ofBar.length > 0) {
          // With its bouts that stay, but for one put past the end of the bar by hand: that
          // one must not push the rest of the day.
          const ends = [...ofBar, ...heldHere].map((bout) => bout.endMs);
          const lastLaid = Math.max(...ofBar.map((bout) => bout.endMs));
          const barEnd = Math.max(
            ...ends.filter((end) => end <= Math.max(lastLaid, blockEndDt.getTime())),
          );
          const rawDurationMin = (barEnd - Date.parse(blockStartIso)) / 60_000;
          // Round up to the next 30 min, matching the grid's block geometry.
          const durationMin = Math.max(30, Math.ceil(rawDurationMin / 30) * 30);
          // Once bouts have started or are placed by hand, the bar keeps its pistes: those that are left to lay use fewer,
          // and the next Generate would lay the others on those alone.
          const liceCount =
            heldHere.length > 0 ? block.liceCount : new Set(ofBar.map((bout) => bout.liceId)).size;
          const realizedEndMin = effStartMin + durationMin;

          const { error: syncErr } = await this.supabase.service
            .from('event_programme_blocks')
            .update({
              start_time: clampedMinToTime(effStartMin),
              end_time: clampedMinToTime(realizedEndMin),
              lice_count: liceCount,
            })
            .eq('id', block.id);
          if (syncErr) throw databaseFailed('the write of event_programme_blocks', syncErr);
          realizedTimes.set(block.id, {
            start: clampedMinToTime(effStartMin),
            end: clampedMinToTime(realizedEndMin),
          });

          // The bar just written is CLAMPED at 23:59 if the run went past
          // midnight, while the bouts inside it were placed by millisecond
          // arithmetic and rolled onto the next calendar day. Bar and fights
          // then disagree permanently — the same fault a bar drag is refused
          // for (block-move-plan.ts, fault 2). `generate` may not refuse: it
          // warns and continues on purpose, so one over-long block does not
          // throw away a whole generated programme. What it must not do is stay
          // SILENT, which is what made this invisible.
          if (crossesDayEnd(realizedEndMin)) {
            warnings.push({
              blockId: block.id,
              message:
                `"${englishName(block)}" runs past midnight. Its bar is pinned to 23:59 and its ` +
                `fights are placed on the following day, so the two do not agree — ` +
                `shorten the day or move this block.`,
              suggestedEndTime: clampedMinToTime(realizedEndMin),
              overflowMinutes: realizedEndMin - DAY_LAST_MIN,
            });
          }

          cursorByDay[block.dayIndex] = realizedEndMin;
        } else {
          cursorByDay[block.dayIndex] = allocatedEndMin;
        }

        blockDiagnostics.push({
          blockId: block.id,
          blockLabel: englishName(block),
          blockType: block.blockType,
          fetchedMatches: matches.length,
          // Use the persisted count so diagnostics reflect what
          // actually landed in the DB, not the scheduler's intent.
          scheduledMatches: persistedCount,
          startedMatches,
          pinnedMatches,
          licesAvailable: blockLices.length,
        });
      } else {
        // Fixed block (admin / break / workshop, or a competition block missing
        // its tournament link). Keep its duration but slide it to the swept
        // start so it never overlaps the block above it, then advance the
        // cursor. This generalizes the old break-only shift to admin
        // (Referee Meeting) and breaks (Lunch) alike — blocks only move later.
        const effEndMin = effStartMin + storedDurationMin;
        if (effStartMin !== storedStartMin) {
          const { error: shiftErr } = await this.supabase.service
            .from('event_programme_blocks')
            .update({
              start_time: clampedMinToTime(effStartMin),
              end_time: clampedMinToTime(effEndMin),
            })
            .eq('id', block.id);
          if (shiftErr) throw databaseFailed('the write of event_programme_blocks', shiftErr);
        }
        // A fixed bar can be pushed past midnight too — by everything that
        // packed above it, not by anything it did. It schedules no fights, so
        // nothing disagrees with it; it simply stops being where the operator
        // put it, and says nothing.
        if (crossesDayEnd(effEndMin)) {
          warnings.push({
            blockId: block.id,
            message:
              `"${englishName(block)}" was pushed past midnight by the blocks above it, ` +
              `so its bar is pinned to 23:59 rather than where it belongs.`,
            suggestedEndTime: clampedMinToTime(effEndMin),
            overflowMinutes: effEndMin - DAY_LAST_MIN,
          });
        }
        cursorByDay[block.dayIndex] = effEndMin;
      }
    }

    const { error: stampErr } = await this.supabase.service
      .from('event_programme_blocks')
      .update({ generated_at: new Date().toISOString() })
      .eq('event_id', eventId);
    if (stampErr) throw databaseFailed('the write of event_programme_blocks', stampErr);

    // Call 6: a round's Pools bar that starts before the round before it ends, as Generate left
    // the bars (the times it just wrote, else the stored ones). A warning; nothing is refused.
    warnings.push(...poolRoundOverlapWarnings(poolBarsAfter(blocksData ?? [], realizedTimes)));
    return { matchesScheduled, workshopSessionsCreated, warnings, blockDiagnostics };
  }

  // ── Move a single fixed block (slice 5: drag in the grid) ──────────────────

  /**
   * Drag a programme block to a new start time on the same day and
   * cascade-shift every match scheduled at or after the block's old
   * start by the same Δ. Keeps the visual order of the grid intact:
   * forward drags push later matches forward; backward drags pull
   * them back. Other days are untouched.
   *
   * Reads everything, then decides in `planBlockMove`, then writes. The order
   * matters: the plan can refuse the whole move (a shift that would carry a bar
   * or a bout past midnight), and a refusal after the bouts had already been
   * written would be the half-applied shift it exists to prevent.
   */
  async moveBlock(
    eventId: string,
    blockId: string,
    dto: { newStartTime: string },
    userId: string,
  ): Promise<{
    block: ProgrammeBlock;
    deltaMinutes: number;
    shiftedMatches: number;
  }> {
    await this.assertWriter(eventId, userId);
    const { data: blockRow, error: blockErr } = await this.supabase.service
      .from('event_programme_blocks')
      .select(BLOCK_ROW_SELECT)
      .eq('id', blockId)
      .eq('event_id', eventId)
      .single();
    if (blockErr || !blockRow) {
      throw new NotFoundException(`Block ${blockId} not found for event ${eventId}`);
    }
    // The bar as stored decides the move; the answer is read with its mark, last.
    const block = blockOfRow(blockRow as Record<string, unknown>, false);

    const deltaMin = hhmmToMinutes(dto.newStartTime) - hhmmToMinutes(block.startTime);
    if (deltaMin === 0) {
      const read = await blockReader(this.supabase.service, eventId);
      return {
        block: read(blockRow as Record<string, unknown>),
        deltaMinutes: 0,
        shiftedMatches: 0,
      };
    }

    const newEndTime = clampedMinToTime(hhmmToMinutes(block.endTime) + deltaMin);

    // The bar's day, so the cascade shifts only that day's bouts, and the
    // Event's zone, the clock both the bar's "HH:MM" and its bouts are read on.
    // Never the server's clock (ruling 411), and never UTC: either one files the
    // bouts of an Event in another zone under another hour, and the bar moves
    // with not one bout following it.
    const { firstDay, zone } = await readEventClock(this.supabase.service, eventId, this.logger);
    const blockDateIso = this.dayOfBar(firstDay, block.dayIndex);

    const { shiftedMatches, updatedRows } = await this.applyDayShift(
      eventId,
      block.dayIndex,
      ({ dayBlocks, matches }) =>
        planBlockMove({
          movedBlockId: blockId,
          movedBlockLabel: englishName(block),
          deltaMin,
          oldStartMin: hhmmToMinutes(block.startTime),
          blockDateIso,
          zone,
          dayBlocks,
          matches,
        }),
    );

    const movedRow = updatedRows.get(blockId);
    const read = await blockReader(this.supabase.service, eventId);
    const updatedBlock: ProgrammeBlock = movedRow
      ? read(movedRow)
      : {
          ...read(blockRow as Record<string, unknown>),
          startTime: dto.newStartTime,
          endTime: newEndTime,
        };

    return { block: updatedBlock, deltaMinutes: deltaMin, shiftedMatches };
  }

  /**
   * Push the rest of a day back (or pull it forward) by a measured delay.
   *
   * The whole-day twin of dragging one bar. It exists because the per-piste
   * "+N" the board already has moves that piste's fights and NOTHING else: the
   * lunch bar, the finals bar and every other piste stay where they were, so
   * the plan drifts out of shape one piste at a time. This moves the bars with
   * the fights.
   *
   * Bars have no status, so the cut is the clock — everything starting at or
   * after `fromTime`. The bouts are cut by the clock too, but the rule that
   * actually protects them is the status allowlist inside the plan: a bout that
   * has begun keeps the time it was given.
   */
  async delayDay(
    eventId: string,
    dto: { dayIndex: number; fromTime: string; deltaMinutes: number },
    userId: string,
  ): Promise<{ deltaMinutes: number; shiftedMatches: number; shiftedBlocks: number }> {
    await this.assertWriter(eventId, userId);
    if (dto.deltaMinutes === 0) {
      return { deltaMinutes: 0, shiftedMatches: 0, shiftedBlocks: 0 };
    }

    // The Event's clock — the same reasoning as `moveBlock`, which this shares
    // its writer with.
    const { firstDay, zone } = await readEventClock(this.supabase.service, eventId, this.logger);
    const blockDateIso = this.dayOfBar(firstDay, dto.dayIndex);

    const { shiftedMatches, updatedRows } = await this.applyDayShift(
      eventId,
      dto.dayIndex,
      ({ dayBlocks, matches }) =>
        planDayDelay({
          deltaMin: dto.deltaMinutes,
          fromMin: hhmmToMinutes(dto.fromTime),
          blockDateIso,
          zone,
          dayBlocks,
          matches,
        }),
    );

    return {
      deltaMinutes: dto.deltaMinutes,
      shiftedMatches,
      shiftedBlocks: updatedRows.size,
    };
  }

  /**
   * Every bout a shift might retime: all of them under every phase under every
   * tournament of this event.
   *
   * The whole event, not one day, because PostgREST cannot span the join to
   * filter by day and the plan filters by wall-clock date anyway. Reading it in
   * one go is what makes the fan-out three round trips instead of one per
   * tournament.
   */
  private async readShiftCandidates(eventId: string): Promise<MoveCandidateMatch[]> {
    const { data: tournamentsData } = await this.supabase.service
      .from('tournaments')
      .select('id')
      .eq('event_id', eventId);
    const tournamentIds = ((tournamentsData ?? []) as Array<{ id: string }>).map((t) => t.id);
    if (tournamentIds.length === 0) return [];

    const { data: phasesData } = await this.supabase.service
      .from('phases')
      .select('id')
      .in('tournament_id', tournamentIds);
    const phaseIds = ((phasesData ?? []) as Array<{ id: string }>).map((p) => p.id);
    if (phaseIds.length === 0) return [];

    const { data: matchesData } = await this.supabase.service
      .from('matches')
      .select(`id, scheduled_at, status, match_number_label, ${ROUND_CODE_INPUTS}`)
      .in('phase_id', phaseIds)
      // Explicit limit: PostgREST deployments with a `max-rows` cap silently
      // truncate otherwise, and a truncated read here does not fail — it
      // cascades PART of the day and reports success. Hardening, matching
      // `schedule-grid.service.ts`; no deployment of this repo sets the cap.
      .limit(10_000);
    return (
      (matchesData ?? []) as unknown as Array<{
        id: string;
        scheduled_at: string | null;
        status: string | null;
      }>
    ).map((m) => ({
      id: m.id,
      scheduledAt: m.scheduled_at,
      status: m.status ?? '',
      // The bout's code (`LSW-P4-M01`), for the refusal to name it; none when unnumbered.
      label: roundCodeOrNull(m),
    }));
  }

  /**
   * The day's programme bars, read BEFORE any write: they are half of what the
   * plan has to refuse on, and a refusal after the bouts had landed would be
   * the half-applied shift the refusal exists to prevent.
   */
  private async readDayBars(eventId: string, dayIndex: number): Promise<MoveDayBlock[]> {
    const { data: dayBlockRows } = await this.supabase.service
      .from('event_programme_blocks')
      .select(BLOCK_ROW_SELECT)
      .eq('event_id', eventId)
      .eq('day_index', dayIndex);
    return ((dayBlockRows ?? []) as Record<string, unknown>[]).map((row) => {
      const b = blockOfRow(row, false);
      return {
        id: b.id,
        label: englishName(b),
        startMin: hhmmToMinutes(b.startTime),
        endMin: hhmmToMinutes(b.endTime),
      };
    });
  }

  /**
   * Retime every planned bout in ONE round trip, and tell the alerts.
   *
   * It used to be one round trip per bout, and a whole-day cascade is hundreds
   * of them. The write only moves bouts that exist and still wait to be fought
   * (0231): a bout deleted since the read is not made again, and one started
   * since keeps its time.
   *
   * Returns what the database says it MOVED, never what we asked for: that
   * number is what the operator is told moved, and a partly-applied cascade
   * reported as a complete one is the lie this path used to tell.
   */
  private async writeMatchShifts(shifts: PlannedMatchShift[]): Promise<number> {
    let shiftedMatches = 0;
    if (shifts.length > 0) {
      const { data: moved, error: shiftErr } = await this.supabase.service.rpc(
        'programme_retime_bouts',
        { p_rows: shifts.map((s) => ({ id: s.id, scheduled_at: s.scheduledAt })) },
      );
      if (shiftErr) throw databaseFailed('the call of programme_retime_bouts', shiftErr);
      shiftedMatches = movedCount(moved, 'programme_retime_bouts');
    }
    // Every retimed bout owes its queued "starts in N minutes" a new time, in
    // ONE call. Refreshing per bout would put four reads back on every fight in
    // a cascade that can cover a whole day.
    await this.matchAlerts?.refresh(shifts.map((s) => s.id));
    return shiftedMatches;
  }

  /**
   * Read the day, let the caller decide, then write — the one path both
   * running-late controls take.
   *
   * The order is load-bearing. Everything is read before anything is written,
   * because the plan can refuse the whole shift (a bar or a bout carried past
   * midnight) and a refusal after the bouts had landed would be exactly the
   * half-applied shift the refusal exists to prevent.
   */
  private async applyDayShift(
    eventId: string,
    dayIndex: number,
    decide: (ctx: {
      dayBlocks: MoveDayBlock[];
      matches: MoveCandidateMatch[];
    }) => ReturnType<typeof planBlockMove>,
  ): Promise<{ shiftedMatches: number; updatedRows: Map<string, Record<string, unknown>> }> {
    const candidateMatches = await this.readShiftCandidates(eventId);
    const dayBlocks = await this.readDayBars(eventId, dayIndex);

    const plan = decide({ dayBlocks, matches: candidateMatches });
    // Coded, with its facts beside the English sentence: the schedule words it in the
    // organiser's language (`midnight-refusal.ts` in web-admin).
    if (plan.refusal) {
      throw new BadRequestException({
        code: 'schedule_past_midnight',
        message: plan.refusal,
        ...plan.refusalFacts,
      });
    }

    const shiftedMatches = await this.writeMatchShifts(plan.matchShifts);

    // Then the bars: every one at or after the cut moves by the same Δ, so the
    // day keeps its shape behind whatever prompted the shift.
    const updatedRows = new Map<string, Record<string, unknown>>();
    for (const s of plan.blockShifts) {
      const { data: updatedRow } = await this.supabase.service
        .from('event_programme_blocks')
        .update({ start_time: clampedMinToTime(s.startMin), end_time: clampedMinToTime(s.endMin) })
        .eq('id', s.id)
        .select(BLOCK_ROW_SELECT)
        .single();
      if (updatedRow) updatedRows.set(s.id, updatedRow as Record<string, unknown>);
    }

    return { shiftedMatches, updatedRows };
  }

  /**
   * Resize a block by setting a new end_time. Start_time stays as
   * stored — the operator dragged the bottom edge on the grid, not
   * the top. Validates newEndTime > startTime; no cascade applied,
   * the FE's place-with-shift helper handles neighbour reflow
   * client-side then PATCHes the moved matches via
   * `PATCH /matches/:id/schedule`.
   */
  async resizeBlock(
    eventId: string,
    blockId: string,
    dto: { newStartTime?: string; newEndTime?: string },
    userId: string,
  ): Promise<{ block: ProgrammeBlock }> {
    await this.assertWriter(eventId, userId);
    const { data: blockRow, error: blockErr } = await this.supabase.service
      .from('event_programme_blocks')
      .select(BLOCK_ROW_SELECT)
      .eq('id', blockId)
      .eq('event_id', eventId)
      .single();
    if (blockErr || !blockRow) {
      throw new NotFoundException(`Block ${blockId} not found for event ${eventId}`);
    }
    // The bar as stored decides the move; the answer is read with its mark, last.
    const block = blockOfRow(blockRow as Record<string, unknown>, false);

    // Whichever edge wasn't dragged keeps its current value; the resulting
    // window must still be start < end.
    const nextStart = dto.newStartTime ?? block.startTime;
    const nextEnd = dto.newEndTime ?? block.endTime;
    if (hhmmToMinutes(nextEnd) <= hhmmToMinutes(nextStart)) {
      throw new BadRequestException(
        `Block "${englishName(block)}" end (${nextEnd}) must be after start (${nextStart})`,
      );
    }

    const patch: Record<string, unknown> = {};
    if (dto.newStartTime) patch['start_time'] = dto.newStartTime;
    if (dto.newEndTime) patch['end_time'] = dto.newEndTime;
    if (Object.keys(patch).length === 0) {
      return { block: (await blockReader(this.supabase.service, eventId))(blockRow) };
    }

    const { data: updatedRow, error: updErr } = await this.supabase.service
      .from('event_programme_blocks')
      .update(patch)
      .eq('id', blockId)
      .eq('event_id', eventId)
      .select(BLOCK_ROW_SELECT)
      .single();
    if (updErr) throw databaseFailed('the write of event_programme_blocks', updErr);
    const read = await blockReader(this.supabase.service, eventId);
    const updatedBlock = updatedRow
      ? read(updatedRow as Record<string, unknown>)
      : { ...read(blockRow as Record<string, unknown>), startTime: nextStart, endTime: nextEnd };
    return { block: updatedBlock };
  }

  /**
   * Re-fan a group of matches (a pool or a single-elim bracket sub-tree) across
   * the given lices from a start time. Branch-aware for brackets; the group is
   * seeded to land AFTER whatever already occupies those lices (no overlap).
   */
  async scheduleGroup(
    eventId: string,
    dto: ScheduleGroupDto,
    userId: string,
  ): Promise<{
    scheduled: Array<{ matchId: string; liceId: string; scheduledAt: string }>;
    imbalancePercent: number;
    unscheduled: string[];
  }> {
    await this.assertWriter(eventId, userId);
    return this.scheduleGroupUnchecked(eventId, dto);
  }

  /**
   * The same re-fan with NO authorization, for trusted server-side callers.
   *
   * Only `SwissPairingService.scheduleRound` uses it: that path has no HTTP
   * caller to attribute, and the round advance it belongs to is authorized
   * upstream. The name is deliberately loud — an optional `userId` that
   * silently skipped the check when omitted would be a fail-open default, and
   * fail-open is the defect this slice exists to close.
   */
  async scheduleGroupUnchecked(
    eventId: string,
    dto: ScheduleGroupDto,
  ): Promise<{
    scheduled: Array<{ matchId: string; liceId: string; scheduledAt: string }>;
    imbalancePercent: number;
    unscheduled: string[];
  }> {
    if (dto.matchIds.length === 0 || dto.liceIds.length === 0) {
      return { scheduled: [], imbalancePercent: 0, unscheduled: dto.matchIds };
    }

    // Each bout is spaced at its own planned length (`resolveMatchLengths`, below),
    // with the sheet's gap and rest (ADR-018).
    const sheet = await readProgrammeSheet(this.supabase.service, eventId);
    await assertMatchesBelongToEvent(this.supabase.service, eventId, dto.matchIds);

    const { data: matchRows, error: mErr } = await this.supabase.service
      .from('matches')
      .select(
        'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, pool_id, match_number_label, phase_id, bracket_slot_id, planned_duration_override_minutes, status, lice_id, scheduled_at, phases!inner(tournament_id)',
      )
      .in('id', dto.matchIds);
    if (mErr) throw databaseFailed('the read of matches', mErr);
    const groupRows = (matchRows ?? []) as unknown as Array<
      LengthRow & {
        status: string;
        lice_id: string | null;
        scheduled_at: string | null;
        red_registration_id: string | null;
        blue_registration_id: string | null;
        red_team_id: string | null;
        blue_team_id: string | null;
        pool_id: string | null;
        match_number_label: string | null;
        bracket_slot_id: string | null;
        phases: Embedded<{ tournament_id: string }>;
      }
    >;
    // A bout that has started stays where it is; the others are laid around it (ADR-020). One with
    // no place holds none, and takes no part.
    const rows = groupRows.filter(
      (r) => !hasStartedStatus(r.status) || (r.lice_id !== null && r.scheduled_at !== null),
    );
    if (groupRows.length > 0 && groupRows.every((r) => hasStartedStatus(r.status))) {
      throw boutStarted(groupRows.length);
    }
    await assertLicesBelongToEvent(this.supabase.service, eventId, dto.liceIds);

    // Lices in the operator's requested order (anchor i → liceIds[i]).
    const { data: liceRows } = await this.supabase.service
      .from('lices')
      .select('id, name, sort_order')
      .in('id', dto.liceIds);
    const liceById = new Map(
      ((liceRows ?? []) as Array<{ id: string; name: string; sort_order: number | null }>).map(
        (l) => [l.id, l],
      ),
    );
    const lices = dto.liceIds
      .map((id, i) => {
        const l = liceById.get(id);
        return l ? { id: l.id, name: l.name, sortOrder: i } : null;
      })
      .filter((l): l is { id: string; name: string; sortOrder: number } => l !== null);
    if (lices.length === 0) throw new BadRequestException('No valid lices to schedule onto');

    // Seed each lice's first-free time from its existing occupants (excluding
    // the group) so the re-fan appends instead of overlapping them. An occupant
    // ends at its own length, resolved with the group's in one call — the same
    // lengths `MatchPlacementService` then judges the placement by.
    const groupIds = new Set(dto.matchIds);
    const { data: occRows } = await this.supabase.service
      .from('matches')
      .select('id, lice_id, scheduled_at, phase_id, planned_duration_override_minutes')
      .in('lice_id', dto.liceIds);
    const occupants = (
      (occRows ?? []) as unknown as Array<
        LengthRow & { lice_id: string | null; scheduled_at: string | null }
      >
    ).filter(
      (o): o is LengthRow & { lice_id: string; scheduled_at: string } =>
        !groupIds.has(o.id) && !!o.lice_id && !!o.scheduled_at,
    );
    const lengths = await resolveMatchLengths(
      this.supabase.service,
      eventId,
      [...rows, ...occupants].map(lengthInput),
    );
    const liceBusyUntil: Record<string, string> = {};
    for (const o of occupants) {
      const end = new Date(
        new Date(o.scheduled_at).getTime() + plannedLengthOf(lengths, o.id) * 60_000,
      ).toISOString();
      if (!liceBusyUntil[o.lice_id] || liceBusyUntil[o.lice_id]! < end) {
        liceBusyUntil[o.lice_id] = end;
      }
    }

    // One re-fanned group is one Pool or one bracket, so one Tournament. Every
    // row is compared rather than the first: `.in()` has no order, and a group
    // naming two Tournaments has no single rest to take.
    const groupTournamentIds = new Set(
      rows.map((r) => embeddedOne(r.phases)?.tournament_id ?? null),
    );
    const groupTournamentId = [...groupTournamentIds][0];
    if (groupTournamentIds.size !== 1 || !groupTournamentId) {
      throw new BadRequestException('Every Match of a group must be in one tournament');
    }

    const bracketSlotIds = rows.map((r) => r.bracket_slot_id).filter((id): id is string => !!id);
    const coords = await this.loadBracketCoords(bracketSlotIds);
    const shape =
      dto.mode === 'bracket-branch' ? await this.loadBracketShape(bracketSlotIds) : undefined;
    const split = roundSplit(shape);
    const feeders = feedersInBracket(rows, coords, shape);

    const result = scheduleMatches(
      rows.map((r) => {
        const c =
          dto.mode === 'bracket-branch' && r.bracket_slot_id
            ? coords.get(r.bracket_slot_id)
            : undefined;
        return {
          id: r.id,
          ...schedulerSides(r),
          estimatedDurationMinutes: plannedLengthOf(lengths, r.id),
          poolId: dto.mode === 'pool' ? r.pool_id : null,
          matchNumberLabel: r.match_number_label,
          bracketRound: c?.round ?? null,
          bracketPosition: c?.position ?? null,
          wbRounds: split.wbRounds,
          lbRounds: split.lbRounds,
          fedBy: feeders.get(r.id) ?? [],
        };
      }),
      lices,
      {
        startTime: dto.startTime,
        transitionMinutes: sheet.matchGapSeconds / 60,
        // The group's Tournament, for its rest. A bracket takes no break
        // whatever this says. Refused rather than guessed, as the run window
        // refuses it: falling back to the Event's rest would give a Pool a
        // break its Tournament had switched off, and say nothing.
        midRestMinutes: sheetRestFor(sheet, groupTournamentId),
        poolAffinity: dto.mode === 'pool' ? 'strict' : 'bracket-branch',
        liceBusyUntil,
        held: rows.flatMap((r) => {
          if (!hasStartedStatus(r.status)) return [];
          const startMs = Date.parse(r.scheduled_at!);
          const endMs = startMs + plannedLengthOf(lengths, r.id) * 60_000;
          return [{ matchId: r.id, liceId: r.lice_id!, startMs, endMs }];
        }),
      },
    );

    // One batch through the placement owner. It attempts every write, refreshes
    // the alerts of the rows that committed BEFORE it throws — a partly-applied
    // re-fan still moved those bouts, and their alerts are wrong whether or not
    // the caller gets a 400 — and its message says how many moved, so the
    // caller knows a reload is required rather than assuming a no-op. Both grid
    // callers refetch unconditionally, which is what makes that safe.
    //
    // The scheduler already avoided the pistes' existing occupants through
    // `liceBusyUntil`; placement is what confirms it against the database.
    await this.placement.placeMatches(
      eventId,
      result.scheduledMatches.map((sm) => ({
        matchId: sm.matchId,
        liceId: sm.liceId,
        scheduledAt: sm.scheduledAt,
        ...(dto.pinned ? { pinned: true } : {}),
      })),
    );

    return {
      scheduled: result.scheduledMatches.map((sm) => ({
        matchId: sm.matchId,
        liceId: sm.liceId,
        scheduledAt: sm.scheduledAt,
      })),
      imbalancePercent: result.imbalancePercent,
      unscheduled: result.unscheduled,
    };
  }

  /** Rename a single programme block (admin / break / workshop bar). */
  /**
   * Create a SINGLE programme block (the grid's "add break" + Undo-after-
   * delete paths). Appends one row at the next sort_order on its day, so it
   * lands after any existing blocks. Competition-only fields fall back to the
   * non-competition zero values when omitted.
   */
  async createBlock(
    eventId: string,
    dto: CreateBlockDto,
    userId: string,
  ): Promise<{ block: ProgrammeBlock }> {
    await this.assertWriter(eventId, userId);
    await this.assertBarsBelongToEvent(eventId, [dto]);
    // Next sort_order on the day = max existing + 1 (computed in JS — PostgREST
    // has no MAX without an RPC). Ordered desc so the first row is the highest.
    const { data: existing } = await this.supabase.service
      .from('event_programme_blocks')
      .select('sort_order')
      .eq('event_id', eventId)
      .eq('day_index', dto.dayIndex)
      .order('sort_order', { ascending: false });
    const highest = ((existing ?? [])[0] as { sort_order: number } | undefined)?.sort_order ?? -1;

    const { data, error } = await this.supabase.service
      .from('event_programme_blocks')
      .insert({
        event_id: eventId,
        day_index: dto.dayIndex,
        sort_order: highest + 1,
        block_type: dto.blockType,
        label: dto.label ?? null,
        name_kind: dto.nameKind ?? null,
        competition_id: dto.competitionId ?? null,
        competition_phase: dto.competitionPhase ?? null,
        competition_round: dto.competitionRound ?? 1,
        workshop_id: dto.workshopId ?? null,
        lice_count: dto.liceCount ?? 0,
        start_time: dto.startTime,
        end_time: dto.endTime,
        color_hex: dto.colorHex ?? null,
      })
      .select(BLOCK_ROW_SELECT)
      .single();
    if (error || !data) throw databaseFailed('the write of event_programme_blocks', error ?? {});
    const read = await blockReader(this.supabase.service, eventId);
    return { block: read(data as Record<string, unknown>) };
  }

  async updateBlockLabel(
    eventId: string,
    blockId: string,
    dto: UpdateBlockLabelDto,
    userId: string,
  ): Promise<{ block: ProgrammeBlock }> {
    await this.assertWriter(eventId, userId);
    // Label is required; color is optional — only patch what was sent.
    // Null takes a typed name away: the block is named at display again (ruling 85).
    if (dto.label === null) await assertNamesItself(this.supabase.service, eventId, blockId);
    const patch: Record<string, unknown> = { label: dto.label };
    if (dto.colorHex !== undefined) patch['color_hex'] = dto.colorHex;
    const { data: updatedRow, error } = await this.supabase.service
      .from('event_programme_blocks')
      .update(patch)
      .eq('id', blockId)
      .eq('event_id', eventId)
      .select(BLOCK_ROW_SELECT)
      .single();
    if (error || !updatedRow) {
      throw new NotFoundException(`Block ${blockId} not found for event ${eventId}`);
    }
    const read = await blockReader(this.supabase.service, eventId);
    return { block: read(updatedRow as Record<string, unknown>) };
  }

  /**
   * Delete a single programme block. Matches scheduled INSIDE the
   * block's time window on the same day are unscheduled
   * (scheduled_at + lice_id → null) so they reappear in the
   * Unscheduled sidebar — operator decides what to do next.
   * Matches OUTSIDE the window are left in place; operator runs
   * Generate Grid for a full reflow.
   *
   * Reads "10:00" on the Event's clock (`readEventClock`, `barInstant`), the
   * clock Generate placed the bouts on, so the [start, end) window catches
   * exactly the bouts inside the bar. `moveBlock` and `delayDay` read the same.
   */
  async deleteBlock(
    eventId: string,
    blockId: string,
    userId: string,
  ): Promise<{ deletedId: string; unscheduledMatchIds: string[] }> {
    await this.assertWriter(eventId, userId);
    // 1. Load the block (event-scoped guard rejects cross-event ids).
    const { data: blockRow, error: blockErr } = await this.supabase.service
      .from('event_programme_blocks')
      .select('id, event_id, day_index, start_time, end_time')
      .eq('id', blockId)
      .eq('event_id', eventId)
      .maybeSingle();
    if (blockErr) throw databaseFailed('the read of event_programme_blocks', blockErr);
    if (!blockRow) throw new NotFoundException(`Block ${blockId} not found for event ${eventId}`);

    // 2. Compute [startIso, endIso) for the block's day, on the Event's clock:
    //    the clock Generate placed the bouts on (ruling 411). Any other clock
    //    misses the bouts under the bar and catches an unrelated set an offset
    //    away — the delete then unschedules the wrong ones.
    const { firstDay, zone } = await readEventClock(this.supabase.service, eventId, this.logger);
    const day = this.dayOfBar(firstDay, blockRow.day_index as number);
    // A real day and a minute ≥ 0 always place: the `!` narrows, it hides no case.
    const startIso = barInstant(day, hhmmToMinutes(blockRow.start_time as string), zone)!;
    const endIso = barInstant(day, hhmmToMinutes(blockRow.end_time as string), zone)!;

    // 3. Unschedule matches whose scheduled_at falls inside the window.
    //    Scope through tournaments → phases of THIS event so the update
    //    can't touch other events. matches.scheduled_at + lice_id → null
    //    pushes them back to the Unscheduled sidebar.
    const { data: tournamentsData, error: tErr } = await this.supabase.service
      .from('tournaments')
      .select('id')
      .eq('event_id', eventId);
    if (tErr) throw databaseFailed('the read of tournaments', tErr);
    const tournamentIds = ((tournamentsData ?? []) as Array<{ id: string }>).map((t) => t.id);

    let unscheduledMatchIds: string[] = [];
    if (tournamentIds.length > 0) {
      const { data: phasesData, error: phErr } = await this.supabase.service
        .from('phases')
        .select('id')
        .in('tournament_id', tournamentIds);
      if (phErr) throw databaseFailed('the read of phases', phErr);
      const phaseIds = ((phasesData ?? []) as Array<{ id: string }>).map((p) => p.id);

      if (phaseIds.length > 0) {
        const { data: updated, error: matchErr } = await this.supabase.service
          .from('matches')
          .update({ scheduled_at: null, lice_id: null })
          .in('phase_id', phaseIds)
          .gte('scheduled_at', startIso)
          .lt('scheduled_at', endIso)
          .select('id');
        if (matchErr) throw databaseFailed('the write of matches', matchErr);
        unscheduledMatchIds = ((updated ?? []) as Array<{ id: string }>).map((r) => r.id);
      }
    }

    // 4. Delete the block row last — a matches-update failure above
    //    throws before we touch the block, so partial state isn't
    //    possible.
    const { error: delErr } = await this.supabase.service
      .from('event_programme_blocks')
      .delete()
      .eq('id', blockId)
      .eq('event_id', eventId);
    if (delErr) throw databaseFailed('the write of event_programme_blocks', delErr);

    // Deleting a bar takes the fights under it off the clock, so their alerts
    // have to come off with them. Clearing a time IS a reschedule.
    await this.matchAlerts?.refresh(unscheduledMatchIds);

    return { deletedId: blockId, unscheduledMatchIds };
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private async fetchCompetitionMatches(
    tournamentId: string,
    phase: string | null,
    opts?: { splitFinals?: boolean; poolRound?: number },
  ): Promise<
    Array<{
      id: string;
      red_registration_id: string | null;
      blue_registration_id: string | null;
      red_team_id: string | null;
      blue_team_id: string | null;
      pool_id: string | null;
      pool_sort_order: number | null;
      match_number_label: string | null;
      phase_type: string | null;
      bracket_round: number | null;
      bracket_position: number | null;
      wb_rounds?: number | null;
      lb_rounds?: number | null;
      fed_by?: string[];
      status: string;
      kind: MatchKind;
    }>
  > {
    if (phase === 'pool') {
      const { data: phasesData, error: phasesErr } = await this.supabase.service
        .from('phases')
        .select('id, type, round')
        .eq('tournament_id', tournamentId);
      if (phasesErr) throw databaseFailed('the read of phases', phasesErr);
      const phases = (phasesData ?? []) as Array<{
        id: string;
        type: string;
        round: number | null;
      }>;
      // The bar's own round only: round 1's bouts never land in round 2's bar (0314).
      const poolPhaseIds = phases
        .filter((p) => p.type === 'pool' && (p.round ?? 1) === (opts?.poolRound ?? 1))
        .map((p) => p.id);
      if (poolPhaseIds.length === 0) return [];

      // Pool sort_order joins back to the scheduler so pool i lands on
      // lice i (operator's mental model). Without it the allocator
      // wraps modulo at lice index 0 for every pool — the
      // load-balancing fallback.
      const { data: poolsData } = await this.supabase.service
        .from('pools')
        .select('id, sort_order')
        .in('phase_id', poolPhaseIds);
      const pools = (poolsData ?? []) as Array<{ id: string; sort_order: number | null }>;
      const poolIds = pools.map((p) => p.id);
      if (poolIds.length === 0) return [];
      const poolSortOrder = new Map<string, number | null>(pools.map((p) => [p.id, p.sort_order]));

      const { data: matchesData } = await this.supabase.service
        .from('matches')
        .select(
          'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, pool_id, match_number_label, status',
        )
        .in('pool_id', poolIds)
        .order('pool_id', { ascending: true })
        .order('match_number_label', { ascending: true });
      const rows = (matchesData ?? []) as Array<{
        id: string;
        red_registration_id: string | null;
        blue_registration_id: string | null;
        red_team_id: string | null;
        blue_team_id: string | null;
        pool_id: string | null;
        match_number_label: string | null;
        status: string;
      }>;
      return rows.map((r) => ({
        ...r,
        pool_sort_order: r.pool_id ? (poolSortOrder.get(r.pool_id) ?? null) : null,
        phase_type: 'pool',
        bracket_round: null,
        bracket_position: null,
        kind: 'pool' as const,
      }));
    } else if (phase === 'swiss') {
      return (await this.loadSwissMatches(tournamentId)).map((r) => ({
        ...r,
        kind: 'swiss' as const,
      }));
    } else {
      // Partition the bracket by final round so a 'bracket' block schedules the
      // elimination rounds and a 'finals' block schedules only the final round
      // (gold + bronze) — same classification the estimate used, so the two
      // blocks never fetch the same match twice.
      const loaded = await this.loadBracketMatches(tournamentId);
      const rows = loaded.rows.map((r) => ({
        ...r,
        kind: matchKind(
          r.phase_type,
          r.bracket_round,
          loaded.finalRoundByPhase.get(r.phase_id) ?? null,
        ),
      }));
      if (phase === 'finals') return rows.filter((r) => r.kind === 'finals');
      // 'bracket' (elimination): exclude the final round ONLY when a sibling
      // finals block will schedule it (opts.splitFinals). Without one — a legacy
      // programme with a lone bracket block — keep every match so the final
      // round is scheduled here rather than orphaned. When no round resolves, no
      // Match is finals and every one stays.
      if (!opts?.splitFinals) return rows;
      return rows.filter((r) => r.kind !== 'finals');
    }
  }

  /**
   * A bracket's bouts, split into elimination (earlier rounds) and finals (the highest round — gold
   * and bronze). Shares loadBracketMatches with fetchCompetitionMatches so the estimate and the
   * grid agree on which matches are finals.
   */
  private async bracketCounts(tournamentId: string): Promise<{ bracket: number; finals: number }> {
    const { rows, finalRoundByPhase } = await this.loadBracketMatches(tournamentId);
    const finals = rows.filter((r) =>
      isFinalsMatch(r.bracket_round, finalRoundByPhase.get(r.phase_id) ?? null),
    ).length;
    return { bracket: rows.length, finals };
  }

  /**
   * Bouts the whole Swiss phase will produce: `roundCount × ⌈activeEntrants/2⌉`,
   * summed over the tournament's Swiss phases.
   *
   * Read from the phase CONFIG and the entrant roster, not from `matches`.
   * Only the current round exists at any moment — decision 3 pairs the next
   * one on completion — so counting rows would size the block for round 1 and
   * strand every round after it.
   *
   * A withdrawn entrant still occupies the estimate: the field is frozen at
   * generation, and over-reserving a few minutes is the safe direction.
   */
  private async estimateSwissMatchCount(
    swissPhases: Array<{ id: string; config_json?: unknown }>,
  ): Promise<number> {
    if (swissPhases.length === 0) return 0;

    const { data: entrantRows } = await this.supabase.service
      .from('swiss_entrants')
      .select('phase_id')
      .in(
        'phase_id',
        swissPhases.map((p) => p.id),
      );
    const entrantsByPhase = new Map<string, number>();
    for (const row of (entrantRows ?? []) as Array<{ phase_id: string }>) {
      entrantsByPhase.set(row.phase_id, (entrantsByPhase.get(row.phase_id) ?? 0) + 1);
    }

    let total = 0;
    for (const phase of swissPhases) {
      const entrants = entrantsByPhase.get(phase.id) ?? 0;
      if (entrants < 2) continue;
      const roundCount = parseSwissConfig(phase.config_json)?.roundCount ?? 0;
      if (roundCount < 1) continue;
      total += swissBoutCount(entrants, roundCount);
    }
    return total;
  }

  /**
   * Every Swiss match for a tournament, ordered by round then label.
   *
   * `bracket_round` / `bracket_position` stay null: a Swiss phase has no tree,
   * so `decidePoolAffinity` reads `hasTree === false` and returns `'off'`
   * (greedy). That is the right allocation — a Swiss round spreads ACROSS
   * pistes rather than being pinned to one, unlike a pool.
   */
  private async loadSwissMatches(tournamentId: string): Promise<BracketMatchRow[]> {
    const { data: phasesData } = await this.supabase.service
      .from('phases')
      .select('id, type')
      .eq('tournament_id', tournamentId);
    const swissPhaseIds = ((phasesData ?? []) as Array<{ id: string; type: string }>)
      .filter((p) => p.type === 'swiss')
      .map((p) => p.id);
    if (swissPhaseIds.length === 0) return [];

    const { data: matchesData } = await this.supabase.service
      .from('matches')
      .select(
        'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, pool_id, match_number_label, phase_id, status, swiss_round_id, swiss_rounds(round_number)',
      )
      .in('phase_id', swissPhaseIds)
      .order('match_number_label', { ascending: true });

    const raw = (matchesData ?? []) as unknown as Array<
      SideColumns & {
        id: string;
        pool_id: string | null;
        match_number_label: string | null;
        phase_id: string;
        status: string;
        swiss_rounds: { round_number: number } | Array<{ round_number: number }> | null;
      }
    >;
    const roundOf = (row: (typeof raw)[number]) => embeddedOne(row.swiss_rounds)?.round_number ?? 0;

    return raw
      .slice()
      .sort((a, b) => roundOf(a) - roundOf(b))
      .map((r) => ({
        id: r.id,
        red_registration_id: r.red_registration_id,
        blue_registration_id: r.blue_registration_id,
        red_team_id: r.red_team_id,
        blue_team_id: r.blue_team_id,
        pool_id: r.pool_id,
        pool_sort_order: null,
        match_number_label: r.match_number_label,
        phase_id: r.phase_id,
        status: r.status,
        phase_type: 'swiss',
        bracket_round: null,
        bracket_position: null,
      }));
  }

  /** Slot id → its place and its sources, for bracket matches. Empty input = no query. */
  private async loadBracketCoords(slotIds: string[]): Promise<Map<string, BracketCoords>> {
    const map = new Map<string, BracketCoords>();
    const ids = [...new Set(slotIds)];
    if (ids.length === 0) return map;
    const { data, error } = await this.supabase.service
      .from('bracket_slots')
      .select('id, round, position, source_a_ref, source_b_ref')
      .in('id', ids);
    // A Match's kind, and so its length, depends on its round: a failed read
    // would silently give every final the elimination length.
    if (error) throw databaseFailed('the read of bracket_slots', error);
    for (const s of (data ?? []) as Array<{
      id: string;
      round: number;
      position: number;
      source_a_ref: string | null;
      source_b_ref: string | null;
    }>) {
      map.set(s.id, {
        round: s.round,
        position: s.position,
        sourceARef: s.source_a_ref,
        sourceBRef: s.source_b_ref,
      });
    }
    return map;
  }

  /** The type and config of the bracket these slots belong to; undefined when there is none. */
  private async loadBracketShape(slotIds: string[]): Promise<BracketShape | undefined> {
    const ids = [...new Set(slotIds)];
    if (ids.length === 0) return undefined;
    // A failed read is a fault, never "no bracket": without its shape no bout waits for the bouts
    // that feed it, and a semi-final could be placed beside its own quarter-finals.
    const { data: slots, error: slotsErr } = await this.supabase.service
      .from('bracket_slots')
      .select('phase_id')
      .in('id', ids)
      .limit(1);
    if (slotsErr) throw databaseFailed('the read of bracket_slots', slotsErr);
    const phaseId = (slots ?? [])[0]?.['phase_id'] as string | undefined;
    if (!phaseId) return undefined;
    const { data: phase, error: phaseErr } = await this.supabase.service
      .from('phases')
      .select('type, config_json')
      .eq('id', phaseId)
      .maybeSingle();
    if (phaseErr) throw databaseFailed('the read of phases', phaseErr);
    const row = phase as { type: string; config_json: PhaseConfig | null } | null;
    return row ? { type: row.type, config: row.config_json ?? {} } : undefined;
  }

  /**
   * Load every non-pool (bracket) match for a tournament with its bracket
   * round resolved, plus each bracket phase's final round = the highest round
   * among that phase's Matches (`finalRoundsByPhase`, the rule
   * `resolveMatchLengths` uses). Per phase: a Tournament may hold two brackets,
   * numbered independently, and one number over both called the smaller
   * bracket's final an elimination bout. A match is a "finals" match (gold
   * final + bronze, or the double-elim grand final / reset) iff
   * `isFinalsMatch(bracket_round, its phase's final round)`; everything else —
   * including matches with no resolvable round — is an "elimination" match.
   * Single source of truth so the block-time estimate (`buildSuggestion`) and
   * the block→match routing (`fetchCompetitionMatches`) classify finals
   * identically and never double-schedule. A phase whose rounds do not resolve
   * maps to null, which disables the finals split for it.
   */
  private async loadBracketMatches(tournamentId: string): Promise<{
    rows: BracketMatchRow[];
    finalRoundByPhase: Map<string, number | null>;
  }> {
    const { data: phasesData } = await this.supabase.service
      .from('phases')
      .select('id, type, config_json')
      .eq('tournament_id', tournamentId);
    const phases = (phasesData ?? []) as Array<{
      id: string;
      type: string;
      config_json: PhaseConfig | null;
    }>;
    // The two ELIM types only. This used to be `type !== 'pool'`, which swept
    // a Swiss phase's matches into the Bracket block: they have no
    // bracket_slot_id, so they never matched finalRound and were re-fetched
    // by every bracket block.
    const bracketPhases = phases.filter(
      (p) => p.type === 'single_elim' || p.type === 'double_elim',
    );
    const bracketPhaseIds = bracketPhases.map((p) => p.id);
    if (bracketPhaseIds.length === 0) return { rows: [], finalRoundByPhase: new Map() };
    const shapeByPhase = new Map<string, BracketShape>(
      bracketPhases.map((p) => [p.id, { type: p.type, config: p.config_json ?? {} }]),
    );

    const { data: matchesData } = await this.supabase.service
      .from('matches')
      .select(
        'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, pool_id, match_number_label, phase_id, status, bracket_slot_id',
      )
      .in('phase_id', bracketPhaseIds)
      .order('match_number_label', { ascending: true });
    const raw = (matchesData ?? []) as Array<{
      id: string;
      red_registration_id: string | null;
      blue_registration_id: string | null;
      red_team_id: string | null;
      blue_team_id: string | null;
      pool_id: string | null;
      match_number_label: string | null;
      phase_id: string;
      status: string;
      bracket_slot_id: string | null;
    }>;
    // Join bracket_slots so the scheduler can keep each QF sub-tree on one
    // lice (branch-aware) and so the final round is identifiable.
    const coords = await this.loadBracketCoords(
      raw.map((r) => r.bracket_slot_id).filter((id): id is string => !!id),
    );
    // Per phase: a Tournament may hold two brackets, and both have an `R1P1`.
    const feeders = new Map(
      bracketPhaseIds.flatMap((phaseId) => [
        ...feedersInBracket(
          raw.filter((r) => r.phase_id === phaseId),
          coords,
          shapeByPhase.get(phaseId),
        ),
      ]),
    );
    const rows: BracketMatchRow[] = raw.map((r) => {
      const c = r.bracket_slot_id ? coords.get(r.bracket_slot_id) : undefined;
      const shape = shapeByPhase.get(r.phase_id);
      const split = roundSplit(shape);
      return {
        id: r.id,
        red_registration_id: r.red_registration_id,
        blue_registration_id: r.blue_registration_id,
        red_team_id: r.red_team_id,
        blue_team_id: r.blue_team_id,
        pool_id: r.pool_id,
        pool_sort_order: null,
        match_number_label: r.match_number_label,
        phase_id: r.phase_id,
        status: r.status,
        phase_type: shape?.type ?? null,
        bracket_round: c?.round ?? null,
        bracket_position: c?.position ?? null,
        wb_rounds: split.wbRounds,
        lb_rounds: split.lbRounds,
        fed_by: feeders.get(r.id) ?? [],
      };
    });
    return {
      rows,
      finalRoundByPhase: finalRoundsByPhase(
        rows.map((r) => ({ phase_id: r.phase_id, round: r.bracket_round })),
      ),
    };
  }

  private validateBlocks(blocks: SaveProgrammeDto['blocks']): void {
    for (const block of blocks) {
      if (hhmmToMinutes(block.endTime) <= hhmmToMinutes(block.startTime)) {
        throw new BadRequestException(`Block "${sentName(block)}" must end after it starts`);
      }
      if ((block.competitionRound ?? 1) !== 1 && block.competitionPhase !== 'pool') {
        throw new BadRequestException(`Only a Pools block has a pool round: "${sentName(block)}"`);
      }

      if (block.blockType !== 'competition') continue;

      if (!block.competitionId) {
        throw new BadRequestException(
          `Competition block "${sentName(block)}" requires a tournament`,
        );
      }
      if (!block.competitionPhase) {
        throw new BadRequestException(`Competition block "${sentName(block)}" requires a phase`);
      }
      if (!['pool', 'swiss', 'bracket', 'finals'].includes(block.competitionPhase)) {
        throw new BadRequestException(
          `Competition block "${sentName(block)}" has an invalid phase`,
        );
      }
      if (block.liceCount < 1) {
        throw new BadRequestException(
          `Competition block "${sentName(block)}" requires at least one lice`,
        );
      }
    }
  }
}

/** A block a save sent, named in its refusals: its typed name, else what it is. */
function sentName(block: {
  label?: string | null;
  blockType: string;
  competitionPhase?: string | null;
}) {
  return block.label ?? `the ${block.competitionPhase ?? block.blockType} block`;
}
