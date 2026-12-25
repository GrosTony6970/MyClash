import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
// Value import, not `import type` — `import type` erases the DI metadata and
// the dependency arrives undefined at runtime.
import { OrganizationsService } from '../organizations/organizations.service';
import {
  readableEvent,
  visibleTournaments,
  type PublicReader,
} from '../../common/auth/competition-visibility';
import { buildRoundCode, bracketCodeConfig } from '../matches/round-code.helper';
import { readProgrammeSheet } from '../programme/programme-sheet';
import { resolveMatchLengths } from './match-lengths';
import { plannedLengthOf, sheetRestFor } from './planned-length';
import type { ScheduleGridMatch } from './schedule-grid-match';
import { sideKey } from '@myclash/types/side-key';
import {
  boardOutcome,
  readBoardMatches,
  readBracketSlotSources,
  readFighterNames,
  readPools,
  readSwissRoundNumbers,
} from './schedule-grid-reads';
import { databaseFailed } from '../../common/database-failed';

interface PhaseRow {
  id: string;
  type: string;
  tournament_id: string;
  /** The pool round of a Pool phase (0313); 1 for any other. */
  round: number | null;
  /**
   * Bracket-type phases stash `bracketSize` (and `mainBracketSize` for
   * double-elim) here at bracket-generation time — see
   * phases.service.ts:412+. There is no `tournaments.bracket_size`
   * column despite the name; the canonical source is this jsonb field.
   */
  config_json: Record<string, unknown> | null;
}

interface TournamentRow {
  id: string;
  name: string;
  slug: string | null;
  weapon: string | null;
  color: string | null;
  status: string;
}

/**
 * Build a placeholder fighter label for a bracket slot whose
 * registration hasn't been resolved yet. `source_a_ref` strings are
 * already self-describing (e.g. 'winner of R1P1') so we just
 * title-case the leading verb. Returns null when we have nothing
 * meaningful to show — caller falls back to '?' in that case.
 */
export function formatBracketPlaceholder(type: string | null, ref: string | null): string | null {
  if (!type || !ref) return null;
  if (type === 'winner_of') return `Winner of ${ref.replace(/^winner of /i, '')}`;
  if (type === 'loser_of') return `Loser of ${ref.replace(/^loser of /i, '')}`;
  if (type === 'seed') return `Seed ${ref}`;
  return ref;
}

@Injectable()
export class ScheduleGridService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /**
   * The Event's Tournaments the caller may see: none for an unknown Event, a 404 for a hidden
   * one, and a draft Tournament only for a club member or the Event's active staff (ruling 129,
   * the bar of 127). Its bouts carry the fighters' names.
   */
  private async readVisibleTournaments(
    eventId: string,
    reader: PublicReader,
  ): Promise<TournamentRow[]> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const event = await readableEvent(deps, eventId, reader);
    if (!event) return [];
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, name, slug, weapon, color, status')
      .eq('event_id', eventId);
    if (error) throw new Error(`tournaments read failed: ${error.message}`);
    const rows = await visibleTournaments(deps, event, (data ?? []) as TournamentRow[], reader);
    return rows.filter((t) => Boolean(t.id));
  }

  /**
   * Return every match across every phase (pool / bracket / finals) for the
   * event, with enough hydration for the admin schedule grid:
   *   - `liceId` + `scheduledAt` for placement on the canvas
   *   - registration display names for hover tooltips
   *   - tournament name + phase type for the per-row label
   *
   * Implementation: phase IDs are resolved in code from the tournaments table
   * rather than via a PostgREST nested-embedded filter, which silently
   * returned zero rows in some environments. Each subsequent fetch is a
   * straight `in('column', ids)` lookup — robust and easy to reason about.
   *
   * Matches with `scheduled_at IS NULL` are returned too — the frontend uses
   * them to populate the "Unscheduled" sidebar.
   *
   * Gated on event visibility FIRST: every row below carries both fighters'
   * names, and this route is `@Public()`, so an unannounced event's whole
   * roster was one request away for anyone holding its id. A draft Tournament
   * is left out the same way for anyone but a club member or the Event's
   * active staff (ruling 129); an unknown Event answers `[]`, as it always has.
   */
  async listEventSchedule(eventId: string, reader: PublicReader): Promise<ScheduleGridMatch[]> {
    // 1. Tournaments for this event, as this caller may see them.
    const tournaments = await this.readVisibleTournaments(eventId, reader);
    if (tournaments.length === 0) return [];
    const tournamentIds = tournaments.map((t) => t.id);
    const tournamentById = new Map(tournaments.map((t) => [t.id, t]));

    // 2. Phases under those tournaments — keeps both pool and bracket phases.
    // config_json carries each bracket phase's `bracketSize`, needed by
    // buildRoundCode to resolve round labels (R16/QF/SF/F) instead of B{round}.
    const { data: phasesData, error: phasesErr } = await this.supabase.service
      .from('phases')
      .select('id, type, tournament_id, round, config_json')
      .in('tournament_id', tournamentIds);
    if (phasesErr) throw databaseFailed('the read of phases', phasesErr);
    const phases = ((phasesData ?? []) as PhaseRow[]).filter((p) => Boolean(p.id));
    if (phases.length === 0) return [];
    const phaseIds = phases.map((p) => p.id);
    const phaseById = new Map(phases.map((p) => [p.id, p]));
    // Round-code inputs per bracket phase. Double-elim phases also carry
    // wbRounds/lbRounds so their codes read WBF / LB3 / GF rather than
    // labelling three different rounds "F".
    const codeConfigByPhaseId = new Map<string, ReturnType<typeof bracketCodeConfig>>();
    for (const p of phases) {
      if (p.type === 'pool') continue;
      const cfg = p.config_json ?? null;
      const resolved = bracketCodeConfig(cfg);
      const size = (cfg?.['bracketSize'] ?? cfg?.['mainBracketSize']) as number | undefined;
      codeConfigByPhaseId.set(p.id, {
        ...resolved,
        bracketSize: typeof size === 'number' ? size : null,
      });
    }

    // 3. Matches under those phases — phase-agnostic (no `eq('type', ...)`). Paged by id past
    // PostgREST's 1,000-row cut and put in the board's order (ruling 1138).
    const db = this.supabase.service;
    const matches = await readBoardMatches(db, phaseIds);
    if (matches.length === 0) return [];

    // 3b. Pools — sort_order feeds the canonical roundCode (LSW-P{sort_order+1}-…); the name
    // drives the per-pool tint and the clear-pool handle.
    const distinct = (pick: (m: (typeof matches)[number]) => string | null): string[] => [
      ...new Set(matches.map(pick).filter((id): id is string => Boolean(id))),
    ];
    const poolById = await readPools(
      db,
      distinct((m) => m.pool_id),
    );

    // 3c. Bracket slots — the round feeds the roundCode (LSW-B-QF-M1) and the sources the
    // "Winner of R1P1" placeholders of unfilled bracket cards.
    const bracketSourceBySlotId = await readBracketSlotSources(
      db,
      distinct((m) => m.bracket_slot_id),
    );

    // 3d. Swiss round numbers, so a Swiss match reads LSW-S3-M2 rather than LSW-M2.
    const swissRoundNumberById = await readSwissRoundNumbers(
      db,
      distinct((m) => m.swiss_round_id),
    );

    // 4. Fighter names from the canonical tournament-matches view, keyed by match id; bracket
    // placeholders fill the gaps for unresolved slots.
    const nameByMatchId = await readFighterNames(
      db,
      matches.map((m) => m.id),
    );

    // One resolution for the whole grid, not one per card (ADR-018:115-116),
    // from one read of the sheet — the lengths and the Pools' rests. Every row
    // here came back from `.in('phase_id', phaseIds)`, so `phase_id` is present
    // whatever the column's nullable type says.
    const sheet = await readProgrammeSheet(this.supabase.service, eventId);
    const lengths = await resolveMatchLengths(
      this.supabase.service,
      eventId,
      matches.map((m) => ({
        id: m.id,
        phaseId: m.phase_id as string,
        plannedDurationOverrideMinutes: m.planned_duration_override_minutes,
      })),
      sheet,
    );

    return matches.map((m): ScheduleGridMatch => {
      const phase = m.phase_id ? phaseById.get(m.phase_id) : null;
      const tournament = phase ? (tournamentById.get(phase.tournament_id) ?? null) : null;
      const tournamentName = tournament?.name ?? null;
      const names = nameByMatchId.get(m.id);
      const pool = m.pool_id ? (poolById.get(m.pool_id) ?? null) : null;
      const slotSource = m.bracket_slot_id
        ? (bracketSourceBySlotId.get(m.bracket_slot_id) ?? null)
        : null;

      // Pool sort_order is 0-indexed in the schema; the canonical
      // code uses 1-indexed pool numbers (P1, P2, …).
      const poolNumber = pool && typeof pool.sort_order === 'number' ? pool.sort_order + 1 : null;

      const codeConfig = (phase ? codeConfigByPhaseId.get(phase.id) : null) ?? {
        bracketSize: null,
        wbRounds: null,
        lbRounds: null,
      };

      const roundCode = buildRoundCode({
        weapon: tournament?.weapon ?? null,
        poolNumber,
        bracketRound: slotSource?.round ?? null,
        swissRound: m.swiss_round_id ? (swissRoundNumberById.get(m.swiss_round_id) ?? null) : null,
        ...codeConfig,
        matchNumberLabel: m.match_number_label,
        roundNumber: null,
      });

      // Bracket slots waiting on prior-round / pool results carry
      // their source intent (winner_of/loser_of/seed + ref). Surface
      // it as the fighter label so the operator sees "Winner of
      // R1P1" instead of a blank "?".
      const redFighterName =
        names?.red ??
        (slotSource
          ? formatBracketPlaceholder(slotSource.sourceAType, slotSource.sourceARef)
          : null);
      const blueFighterName =
        names?.blue ??
        (slotSource
          ? formatBracketPlaceholder(slotSource.sourceBType, slotSource.sourceBRef)
          : null);

      return {
        id: m.id,
        matchNumberLabel: m.match_number_label ?? '',
        roundCode,
        status: m.status ?? 'scheduled',
        liceId: m.lice_id,
        scheduledAt: m.scheduled_at,
        startedAt: m.started_at ?? null,
        endedAt: m.ended_at ?? null,
        redFighterName,
        blueFighterName,
        redSideId: sideKey(m.red_registration_id, m.red_team_id),
        blueSideId: sideKey(m.blue_registration_id, m.blue_team_id),
        tournamentName,
        tournamentColor: tournament?.color ?? null,
        tournamentSlug: tournament?.slug ?? null,
        // The grid's geometry and the server's piste-occupancy refusal measure
        // the same bout, so they read the same number: the Event's sheet,
        // through `resolveMatchLengths` (ADR-018). It was a shared constant of
        // five minutes, which agreed with itself and with no organiser.
        durationMinutes: plannedLengthOf(lengths, m.id),
        plannedDurationOverrideMinutes: m.planned_duration_override_minutes,
        pinned: m.pinned,
        phaseType: phase?.type ?? null,
        poolId: m.pool_id,
        poolName: pool?.name ?? null,
        poolRound: m.pool_id ? (phase?.round ?? 1) : null,
        poolTier: pool?.tier ?? null,
        phaseId: m.phase_id,
        tournamentId: phase?.tournament_id ?? null,
        outcome: boardOutcome(m),
        poolRestMinutes: m.pool_id && phase ? sheetRestFor(sheet, phase.tournament_id) : null,
      };
    });
  }
}
