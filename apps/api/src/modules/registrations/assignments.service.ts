import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AssignmentReport,
  AssignmentSummary,
  BlockingMatchEntry,
  BoutRound,
} from '@myclash/types/person-assignments';
import { matchSummaries } from '../matches/match-summaries';
import { MatchAlertRefresherService } from '../notifications/match-alert-refresher.service';
import { SupabaseService } from '../supabase/supabase.service';
// A value import: Nest needs the runtime class for DI metadata (di-wiring guard).
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import { hasRefereed, refereeHasRefereed } from '../referees/off-the-list';
import { isRefereeBoardLocked, refereeBoardLocked } from '../referees/referee-lock';
import { takeOffReferees } from '../referees/referee-role-writes';
import { deletePersonSlots, personDeleteRefusal, reportTeamPart } from '../teams/person-team-seats';
import { databaseFailed } from '../../common/database-failed';
import { assertNotInForfeit, keyRefusal } from './registration-forfeits';
import { closeWaitlistGap } from './waitlist-gap';

/** A key refused a Registration delete: a bout or a forfeit made since the checks (`keyRefusal`). */
const FOREIGN_KEY_VIOLATION = '23503';

/**
 * Operational blocking set for force-delete: a match in any of these
 * statuses prevents a participant from being purged. Matches that
 * haven't been played yet (scheduled / ready / pending) are fine —
 * the force-delete flow deletes them, and its delete spares these statuses
 * (`deleteUnplayedBouts`).
 *
 * Mirrored verbatim by the FE modal's red-banner rendering. If you
 * change this set, the FE copy needs the same update.
 */
export const BLOCKING_MATCH_STATUSES = [
  'running',
  'paused',
  'completed',
  'forfeit',
  'disqualified',
] as const;

export type BlockingMatchStatus = (typeof BLOCKING_MATCH_STATUSES)[number];

function isBlocking(status: string | null | undefined): boolean {
  return (BLOCKING_MATCH_STATUSES as readonly string[]).includes(status ?? '');
}

const roundLogger = new Logger('AssignmentsService');

/**
 * What names each bout of `bouts`, from the one builder of a bout's name: its code
 * (`LSW-P4-M01`, never its stored label) for a bout with a number, its round for one
 * with none.
 */
async function namesOfBouts(
  db: SupabaseClient,
  bouts: AssignmentSummary[],
): Promise<Map<string, { code: string; round: BoutRound }>> {
  const ids = [...new Set(bouts.map((bout) => bout.matchId!))];
  if (ids.length === 0) return new Map();
  // The name only NAMES a bout: a failed read must not refuse a delete that needs none
  // (review, 2026-10-16). The window then names a bout by its stored label, or its
  // Tournament alone, and the log says why.
  let summaries: Awaited<ReturnType<typeof matchSummaries>>;
  try {
    summaries = await matchSummaries(db, ids, null);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    roundLogger.warn(`The names of ${ids.length} bout(s) were not read: ${why}`);
    return new Map();
  }
  const names = new Map<string, { code: string; round: BoutRound }>();
  for (const id of ids) {
    const summary = summaries.get(id);
    if (!summary) continue;
    names.set(id, {
      code: summary.roundCode,
      round: {
        roundToken: summary.roundToken ?? null,
        poolName: summary.poolName || null,
        phaseType: summary.phaseType,
      },
    });
  }
  return names;
}

/** PostgREST embeds resolve as either a single row or an array depending on
 *  FK cardinality; tolerate both. */
type Embed<T> = T | T[] | null;

function firstEmbed<T>(value: Embed<T>): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

interface RegistrationRow {
  id: string;
  tournament_id: string;
  tournaments: Embed<{ id: string; name: string; event_id: string }>;
}

@Injectable()
export class AssignmentsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly matchAlerts: MatchAlertRefresherService,
    // A bout deleted can leave a Tournament's last part over (S4): the last unfought Pool bout.
    @Optional() private readonly tournamentCompletion?: TournamentCompletionService,
  ) {}

  /**
   * The person's referee duties in this Event. A duty carries the GLOBAL person (0063);
   * `personId` is this Event's persons.id, which no duty holds, so reading by it found
   * nothing and force-delete left every duty behind. Scoped to this Event: a global person
   * referees in others too. A person with no global identity holds no duty.
   */
  private async readRefereeDuties(eventId: string, personId: string): Promise<unknown[]> {
    const globalPersonId = await this.globalPersonOf(personId);
    if (globalPersonId === null) return [];
    const { data, error } = await this.supabase.service
      .from('referee_assignments')
      .select(
        // The match branch traverses phases for the same reason the pool branch
        // does: there is no matches.tournament_id and no matches→tournaments FK,
        // so the old `matches(…, tournament_id, tournaments(…))` 400'd the whole
        // query and every referee assignment read back empty.
        'id, scope_type, pool_id, match_id, role, pools(phases(tournament_id, tournaments(id, name))), matches(id, match_number_label, status, phases(tournament_id, tournaments(id, name)))',
      )
      .eq('event_id', eventId)
      .eq('person_id', globalPersonId);
    if (error) throw databaseFailed('the read of referee_assignments', error);
    return data ?? [];
  }

  /** The Global Person of this Event's person; null for one with no profile. */
  private async globalPersonOf(personId: string): Promise<string | null> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('global_person_id')
      .eq('id', personId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of persons', error);
    return (data as { global_person_id: string | null } | null)?.global_person_id ?? null;
  }

  /**
   * One-shot probe: where is `personId` currently assigned within `eventId`?
   * Optional `tournamentId` narrows every list to that single tournament —
   * used by the per-tournament Unassign modal.
   *
   * The returned `hasBlockingMatch` is the single source of truth for the
   * force-delete guard. Both Slice B (registration) and Slice C (person)
   * call this method and refuse the delete when `true`.
   */
  async getEventAssignments(
    eventId: string,
    personId: string,
    tournamentId?: string,
  ): Promise<AssignmentReport> {
    // Every query below raises on error. A dropped error here does not degrade
    // gracefully — it returns a report that says "nothing assigned", which is
    // indistinguishable from the truth and is what let three separate broken
    // queries live in this file unnoticed.

    // 1. Every registration this person has in this event.
    const { data: regRows, error: regErr } = await this.supabase.service
      .from('registrations')
      .select('id, tournament_id, tournaments!inner(id, name, event_id)')
      .eq('person_id', personId)
      .eq('tournaments.event_id', eventId);
    if (regErr) throw databaseFailed('the read of registrations', regErr);

    const allRegs = ((regRows ?? []) as unknown as RegistrationRow[]).filter(
      (r) => firstEmbed(r.tournaments)?.event_id === eventId,
    );
    const regs = tournamentId ? allRegs.filter((r) => r.tournament_id === tournamentId) : allRegs;
    const regIds = regs.map((r) => r.id);
    const regToTournament = new Map<string, { id: string; name: string }>();
    for (const r of regs) {
      regToTournament.set(r.id, {
        id: r.tournament_id,
        name: firstEmbed(r.tournaments)?.name ?? '',
      });
    }

    // 2. Pool memberships for these registrations.
    let pools: AssignmentSummary[] = [];
    if (regIds.length > 0) {
      const { data: poolRows, error: poolErr } = await this.supabase.service
        .from('pool_members')
        .select('registration_id, pools(id, name, phases(tournament_id, tournaments(id, name)))')
        .in('registration_id', regIds);
      if (poolErr) throw databaseFailed('the read of pool_members', poolErr);
      pools = (
        (poolRows ?? []) as unknown as Array<{
          registration_id: string;
          pools: Embed<{
            id: string;
            name: string;
            phases: Embed<{
              tournament_id: string;
              tournaments: Embed<{ id: string; name: string }>;
            }>;
          }>;
        }>
      )
        .map((row) => {
          const pool = firstEmbed(row.pools);
          const t = regToTournament.get(row.registration_id);
          if (!pool || !t) return null;
          return {
            poolId: pool.id,
            poolName: pool.name,
            tournamentId: t.id,
            tournamentName: t.name,
          } as AssignmentSummary;
        })
        .filter((x): x is AssignmentSummary => x !== null);
    }

    // 3. Bracket slots referencing these registrations.
    let bracketSlots: AssignmentSummary[] = [];
    if (regIds.length > 0) {
      const inList = regIds.join(',');
      const { data: slotRows, error: slotErr } = await this.supabase.service
        .from('bracket_slots')
        .select(
          'id, round, position, registration_a_id, registration_b_id, phases(tournament_id, tournaments(id, name))',
        )
        .or(`registration_a_id.in.(${inList}),registration_b_id.in.(${inList})`);
      if (slotErr) throw databaseFailed('the read of bracket_slots', slotErr);
      bracketSlots = (
        (slotRows ?? []) as unknown as Array<{
          id: string;
          round: number;
          position: number;
          registration_a_id: string | null;
          registration_b_id: string | null;
          phases: Embed<{
            tournament_id: string;
            tournaments: Embed<{ id: string; name: string }>;
          }>;
        }>
      )
        .map((row) => {
          const phase = firstEmbed(row.phases);
          const tId = phase?.tournament_id;
          if (!tId) return null;
          if (tournamentId && tId !== tournamentId) return null;
          return {
            slotId: row.id,
            round: row.round,
            position: row.position,
            tournamentId: tId,
            tournamentName: firstEmbed(phase.tournaments)?.name ?? '',
          } as AssignmentSummary;
        })
        .filter((x): x is AssignmentSummary => x !== null);
    }

    // 4. Matches as fighter (red/blue), via the canonical view.
    let matchesAsFighter: AssignmentSummary[] = [];
    if (regIds.length > 0) {
      const inList = regIds.join(',');
      // The view has no tournament_name and never has had one, so naming it
      // 400'd the whole query. The error was dropped, so a fighter's matches
      // read back empty — and the blocking set below silently lost its fighter
      // half. The name comes from regToTournament, the map the pool branch
      // above already resolves through.
      const { data: matchRows, error: matchErr } = await this.supabase.service
        .from('vw_tournament_query_matches')
        .select(
          'match_id, match_number_label, status, tournament_id, red_registration_id, blue_registration_id',
        )
        .or(`red_registration_id.in.(${inList}),blue_registration_id.in.(${inList})`);
      if (matchErr) throw databaseFailed('the read of vw_tournament_query_matches', matchErr);
      matchesAsFighter = (
        (matchRows ?? []) as unknown as Array<{
          match_id: string;
          match_number_label: string | null;
          status: string;
          tournament_id: string;
          red_registration_id: string | null;
          blue_registration_id: string | null;
        }>
      )
        .filter((row) => !tournamentId || row.tournament_id === tournamentId)
        .map((row) => ({
          matchId: row.match_id,
          label: row.match_number_label ?? '',
          status: row.status,
          tournamentId: row.tournament_id,
          // Every row matched on one side or the other being one of regIds, so
          // one of these two lookups always hits.
          tournamentName:
            regToTournament.get(row.red_registration_id ?? '')?.name ??
            regToTournament.get(row.blue_registration_id ?? '')?.name ??
            '',
        }));
    }

    // 5. Matches as referee — the person's bout duties (scope_type='match'), filled below.
    const matchesAsRefereeMap = new Map<string, AssignmentSummary>();

    // 6. Referee assignments (scope-aware).
    const refAssignments = await this.readRefereeDuties(eventId, personId);
    const refereeAssignments: AssignmentSummary[] = [];
    for (const row of (refAssignments ?? []) as unknown as Array<{
      id: string;
      scope_type: string;
      pool_id: string | null;
      match_id: string | null;
      role: string;
      pools: Embed<{
        phases: Embed<{
          tournament_id: string;
          tournaments: Embed<{ id: string; name: string }>;
        }>;
      }>;
      matches: Embed<{
        id: string;
        match_number_label: string | null;
        status: string;
        phases: Embed<{
          tournament_id: string;
          tournaments: Embed<{ id: string; name: string }>;
        }>;
      }>;
    }>) {
      const poolPhase = firstEmbed(firstEmbed(row.pools)?.phases ?? null);
      const matchRow = firstEmbed(row.matches);
      const matchPhase = firstEmbed(matchRow?.phases ?? null);
      const tId = poolPhase?.tournament_id ?? matchPhase?.tournament_id ?? null;
      if (!tId) continue;
      if (tournamentId && tId !== tournamentId) continue;
      const tName =
        firstEmbed(poolPhase?.tournaments ?? null)?.name ??
        firstEmbed(matchPhase?.tournaments ?? null)?.name ??
        '';
      refereeAssignments.push({
        assignmentId: row.id,
        scopeType: row.scope_type,
        scopeId: row.match_id ?? row.pool_id ?? null,
        role: row.role,
        tournamentId: tId,
        tournamentName: tName,
      });
      if (row.scope_type === 'match' && matchRow) {
        matchesAsRefereeMap.set(matchRow.id, {
          matchId: matchRow.id,
          label: matchRow.match_number_label ?? '',
          status: matchRow.status,
          role: row.role,
          tournamentId: tId,
          tournamentName: tName,
        });
      }
    }

    // 7. Her team seats and their running bouts (ruling 1107), scoped like the rest. Never
    //    in matchesAsFighter: a force delete deletes those, and a team's bouts stay.
    const team = await reportTeamPart(this.supabase.service, personId, eventId, tournamentId);

    // A bout with a number reads by its code; one with none carries its round, so the
    // window can name it.
    const names = await namesOfBouts(this.supabase.service, [
      ...matchesAsFighter,
      ...matchesAsRefereeMap.values(),
      ...team.runningBouts,
    ]);
    const named = (m: AssignmentSummary): AssignmentSummary => {
      const name = names.get(m.matchId!);
      if (!name) return m;
      return m.label ? { ...m, label: name.code } : { ...m, ...name.round };
    };
    matchesAsFighter = matchesAsFighter.map(named);
    const matchesAsReferee = Array.from(matchesAsRefereeMap.values(), named);

    // 8. Compute blocking set across both fighter + referee surfaces. A team bout blocks
    //    while it runs only: a completed one does not (ruling 1107).
    const blockingMatches: BlockingMatchEntry[] = [];
    const blocking = (m: AssignmentSummary, reason: BlockingMatchEntry['reason']) => ({
      matchId: m.matchId!,
      label: m.label!,
      status: m.status!,
      reason,
      ...(m.label ? {} : { tournamentName: m.tournamentName, ...names.get(m.matchId!)?.round }),
    });
    for (const m of matchesAsFighter) {
      if (isBlocking(m.status)) blockingMatches.push(blocking(m, 'fighter'));
    }
    for (const m of matchesAsReferee) {
      if (isBlocking(m.status)) blockingMatches.push(blocking(m, 'referee'));
    }
    for (const m of team.runningBouts) blockingMatches.push(blocking(named(m), 'fighter'));

    return {
      personId,
      pools,
      bracketSlots,
      matchesAsFighter,
      matchesAsReferee,
      refereeAssignments,
      teamSeats: team.teamSeats,
      blockingMatches,
      hasBlockingMatch: blockingMatches.length > 0,
    };
  }

  /**
   * Force-delete a single registration. The guard rejects with 409 if
   * the registration's person has any blocking match in the same
   * tournament. Otherwise: hard-delete the unplayed matches that
   * reference this registration (else the matches keys refuse it),
   * then delete the registration (pool_members cascade, bracket_slots
   * null out), and close the gap it leaves on the waiting list, as the
   * plain delete does.
   *
   * Does NOT touch the person row or referee assignments — those are
   * person-scoped and handled by `forceDeletePersonInEvent`.
   *
   * A Registration a forfeit names is refused FIRST, before any delete (ruling 1051): the
   * forfeit's key refused the last delete, after the bouts were gone. A forfeit or a bout made
   * since that read meets a key at the last delete: its own 409 (`keyRefusal`), never the
   * database's generic refusal. A bout that starts after the checks is never deleted with its
   * exchanges: it stays, and its key refuses the last delete the same way. What is left then: the
   * Registration and that bout; the other, unplayed bouts are gone already.
   *
   * The ids of the unplayed bouts it deleted. With `checkOnly` it asks every check and writes
   * nothing: the ids are of the bouts it would delete. Claude says them before anybody answers.
   */
  async forceDeleteRegistration(
    registrationId: string,
    { checkOnly = false }: { checkOnly?: boolean } = {},
  ): Promise<string[]> {
    const { reg, unplayedMatchIds } = await this.checkForceDelete(registrationId);
    if (checkOnly) return unplayedMatchIds;
    await this.deleteUnplayedBouts(unplayedMatchIds);

    const { error } = await this.supabase.service
      .from('registrations')
      .delete()
      .eq('id', registrationId);
    if (error?.code === FOREIGN_KEY_VIOLATION) {
      throw await keyRefusal(this.supabase.service, [registrationId]);
    }
    if (error) throw databaseFailed('the write of registrations', error);
    await closeWaitlistGap(this.supabase.service, reg.tournament_id, reg.waitlist_position);
    return unplayedMatchIds;
  }

  /** Every check of `forceDeleteRegistration`, with no write: the entry, and the bouts that go. */
  private async checkForceDelete(registrationId: string) {
    await assertNotInForfeit(this.supabase.service, registrationId);
    const { data: reg, error: regErr } = await this.supabase.service
      .from('registrations')
      .select('id, person_id, tournament_id, waitlist_position, tournaments(id, name, event_id)')
      .eq('id', registrationId)
      .maybeSingle();
    if (regErr) throw databaseFailed('the read of registrations', regErr);
    if (!reg) throw new NotFoundException(`Registration ${registrationId} not found`);
    const r = reg as unknown as {
      id: string;
      person_id: string;
      tournament_id: string;
      waitlist_position: number | null;
      tournaments: Embed<{ id: string; name: string; event_id: string }>;
    };
    const eventId = firstEmbed(r.tournaments)?.event_id;
    if (!eventId) throw new BadRequestException('Registration is not linked to an event');

    const report = await this.getEventAssignments(eventId, r.person_id, r.tournament_id);
    if (report.hasBlockingMatch) {
      throw new ConflictException({
        code: 'registration_has_started_bouts',
        message: `Cannot force-delete registration ${registrationId}: blocking matches in status ${report.blockingMatches
          .map((m) => `${m.label || m.matchId} (${m.status})`)
          .join(', ')}.`,
        blockingMatches: report.blockingMatches,
      });
    }

    // Unplayed matches that reference this registration must be removed
    // before the foreign keys matches.{red,blue}_registration_id let
    // the registration delete go through.
    const unplayedMatchIds = report.matchesAsFighter
      .map((m) => m.matchId)
      .filter(Boolean) as string[];
    // Its bouts take their crews with them (0179): the same wait for an unlock.
    await this.assertNoLockedDutyGoes(eventId, 0, unplayedMatchIds);
    return { reg: r, unplayedMatchIds };
  }

  /**
   * Delete a Fighter's unplayed bouts, then bring the alerts of their Pools' referees in line.
   *
   * The delete itself spares a bout that started or ended since the statuses were read
   * (`BLOCKING_MATCH_STATUSES`): its exchanges would go with it (ON DELETE CASCADE). The key of a
   * bout it spares then refuses the Registration's delete (`keyRefusal`); the others stay deleted.
   *
   * A locked duty on a Pool starts at the Pool's earliest placed bout, and that bout can be one
   * of these: its "your duty starts soon" would ring at the old minute (operator ruling 221).
   * The Pools come back from the delete itself: afterwards the bouts cannot be read.
   *
   * So do their Tournaments, each then asked whether its last part is over (S4): deleting the last
   * unfought Pool bout of a Pools-only Tournament ends it, as fighting it would have.
   */
  private async deleteUnplayedBouts(matchIds: readonly string[]): Promise<void> {
    if (matchIds.length === 0) return;
    const { data, error } = await this.supabase.service
      .from('matches')
      .delete()
      .in('id', matchIds)
      .not('status', 'in', `(${BLOCKING_MATCH_STATUSES.join(',')})`)
      .select('pool_id, phases(tournament_id)');
    if (error) throw databaseFailed('the write of matches', error);
    const bouts = (data ?? []) as Array<{
      pool_id: string | null;
      phases: Embed<{ tournament_id: string }>;
    }>;
    await this.matchAlerts.refreshPools(bouts.map((bout) => bout.pool_id));
    const tournaments = bouts.map((bout) => firstEmbed(bout.phases)?.tournament_id);
    await this.settleTournaments(new Set(tournaments.filter((id): id is string => !!id)));
  }

  /**
   * Each Tournament asked once; a failure is logged, never fails the delete already done. Never
   * reopens (`completeIfOver`): a delete makes no bout to fight.
   */
  private async settleTournaments(tournamentIds: ReadonlySet<string>): Promise<void> {
    for (const tournamentId of tournamentIds) {
      try {
        await this.tournamentCompletion?.completeIfOver(tournamentId);
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        roundLogger.warn(
          `Tournament completion after a bout delete of ${tournamentId} failed: ${why}`,
        );
      }
    }
  }

  /**
   * While the referee board is locked (ADR-019) a deletion that takes a referee duty with
   * it waits for an unlock: the person's own duties, or the crew of a bout of theirs that
   * goes (0179 cascades those rows). Checked before the first delete.
   */
  private async assertNoLockedDutyGoes(
    eventId: string,
    ownDuties: number,
    boutIds: readonly string[],
  ): Promise<void> {
    if (!(await isRefereeBoardLocked(this.supabase.service, eventId))) return;
    if (ownDuties > 0) throw refereeBoardLocked();
    if (boutIds.length === 0) return;
    const { data, error } = await this.supabase.service
      .from('referee_assignments')
      .select('id')
      .in('match_id', boutIds)
      .limit(1);
    if (error) throw new Error(`Could not read the crews of the bouts: ${error.message}`);
    if ((data ?? []).length > 0) throw refereeBoardLocked();
  }

  /**
   * Force-delete a person from a specific event:
   *
   *   0. Somebody who has refereed a bout that has started keeps that duty (ruling 1066): 409
   *      `referee_has_refereed`, a duty on the whole Pool read through its bouts.
   *   1. Probe the event-scoped assignment graph; refuse with 409 if
   *      any blocking match exists (fighter, team member or referee;
   *      `registration_has_started_bouts`, as one Registration's door), or
   *      if a forfeit names one of the person's registrations (ruling 1051).
   *      A key's refusal at the registrations' delete is `keyRefusal`'s 409.
   *   2. Take the person off their teams: their seats empty (rulings 1107, 1181).
   *      Then force-delete each of the person's registrations in the event
   *      (Slice B logic — deletes their unplayed matches, then the
   *      registration; pool_members cascade, bracket_slots null out).
   *   3. Remove the person's referee assignments scoped to this event
   *      (`take_off_referees`: a bout that started since keeps its referee).
   *   4. Delete the person row.
   *
   * The person's other events (if any) are not touched.
   *
   * THE RACE: a bout of theirs that starts after step 1 stays, and its key refuses step 2's
   * delete (409). That leaves it half done: their team seats are empty and their other, unplayed
   * bouts are gone, while their registrations, their referee duties and the person all stay.
   */
  async forceDeletePersonInEvent(personId: string, eventId: string): Promise<void> {
    const globalPersonId = await this.globalPersonOf(personId);
    if (globalPersonId && (await hasRefereed(this.supabase.service, eventId, globalPersonId))) {
      throw refereeHasRefereed();
    }
    const report = await this.getEventAssignments(eventId, personId);
    if (report.hasBlockingMatch) {
      throw new ConflictException({
        code: 'registration_has_started_bouts',
        message: `Cannot force-delete person ${personId} from event ${eventId}: blocking matches in status ${report.blockingMatches
          .map((m) => `${m.label || m.matchId} (${m.status})`)
          .join(', ')}.`,
        blockingMatches: report.blockingMatches,
      });
    }

    // Their unplayed bouts (the report scoped + filtered them), deleted in one batch below.
    const unplayedMatchIds = report.matchesAsFighter
      .map((m) => m.matchId)
      .filter((id): id is string => typeof id === 'string');
    await this.assertNoLockedDutyGoes(eventId, report.refereeAssignments.length, unplayedMatchIds);

    // Step 2 — force-delete every registration in this event.
    // matchesAsFighter is already the per-event scope (probe was eventId-scoped),
    // so we can derive the registration ids from the assignment graph.
    const { data: regRows, error: regErr } = await this.supabase.service
      .from('registrations')
      .select('id, tournament_id, waitlist_position, tournaments!inner(id, name, event_id)')
      .eq('person_id', personId)
      .eq('tournaments.event_id', eventId);
    if (regErr) throw databaseFailed('the read of registrations', regErr);

    const entries = (regRows ?? []) as Array<{
      id: string;
      tournament_id: string;
      waitlist_position: number | null;
    }>;
    const regIds = entries.map((entry) => entry.id);
    // A forfeit naming any of them refuses the whole delete, before anything goes (ruling 1051).
    for (const regId of regIds) await assertNotInForfeit(this.supabase.service, regId);

    // Her seats empty and her Reserve places go, after every check (ruling 1107). Her
    // teams' bouts stay: none of them is in matchesAsFighter.
    await deletePersonSlots(this.supabase.service, personId);
    await this.deleteUnplayedBouts(unplayedMatchIds);

    if (regIds.length > 0) {
      const { error: delRegsErr } = await this.supabase.service
        .from('registrations')
        .delete()
        .in('id', regIds);
      if (delRegsErr?.code === FOREIGN_KEY_VIOLATION) {
        throw await keyRefusal(this.supabase.service, regIds);
      }
      if (delRegsErr) throw databaseFailed('the write of registrations', delRegsErr);
      for (const entry of entries)
        await closeWaitlistGap(this.supabase.service, entry.tournament_id, entry.waitlist_position);
    }

    // Step 3 — referee cleanup: the person's referee_assignments rows in this
    //   event. The scope_type='match' ones may reference now-deleted matches,
    //   that's fine.
    const refAssignmentIds = report.refereeAssignments
      .map((a) => a.assignmentId)
      .filter((id): id is string => typeof id === 'string');
    await takeOffReferees(this.supabase.service, eventId, refAssignmentIds);

    // Step 4 — delete the person.
    const { error: delPersonErr } = await this.supabase.service
      .from('persons')
      .delete()
      .eq('id', personId);
    if (delPersonErr) {
      throw await personDeleteRefusal(this.supabase.service, personId, eventId, delPersonErr);
    }
  }
}
