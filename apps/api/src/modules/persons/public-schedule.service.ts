/**
 * public-schedule.service.ts — T-608
 *
 * Returns any Person's schedule with privacy filters applied.
 * Shared between:
 *   - GET /events/:eventId/people/:personId/schedule (public) — through
 *     `getPublicSchedule`, which gates the Event and the person first
 *   - GET /events/:eventId/my-schedule (T-805) and /me/upcoming — straight to
 *     `getSchedule`: both resolve the person from the caller's own identity for
 *     that Event, so the person is in that Event by construction. That identity
 *     is only as strong as its source: a guest picks themselves off the roster
 *     (`POST /events/:eventId/guest-sessions`) with no proof, by design
 *     (ARCHITECTURE.md §12).
 *
 * AC:
 *   - matches + referee_slots always included
 *   - workshops included unless hide_workshops_publicly=true AND not own person
 *   - email never returned
 *   - 100ms p95 target (relies on DB indexes on person_id + event_id)
 */

import { Injectable, Logger } from '@nestjs/common';
import { DEFAULT_EVENT_TIMEZONE } from '@myclash/time';
import {
  PUBLIC_TOURNAMENT_STATUSES,
  type PublicReader,
} from '../../common/auth/competition-visibility';
import { readEventPerson } from '../../common/auth/event-person-gate';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { PrivacyService } from './privacy.service';
import {
  readPersonTeaching,
  readPersonWorkshops,
  type WorkshopEnrollment,
  type WorkshopTeachingSession,
} from './person-workshops';
import { computeMatchKind, fetchBracketRounds, fetchSwissRounds } from './match-kind.util';
import { sideColorsFromScoringConfig, type SideColors } from '../events/side-colors';
import { TEAM_SIDE_EMBEDS } from '../matches/bout-side-labels';
import { LIST_BOARD_ROUNDS, LIST_BOARD_RULES, listBoardOf } from '../matches/list-board';
import { roundCodeFromMatchRow } from '../matches/round-code.helper';
import { boutsFoughtBy, memberBoutKept, type OwnEntries, ownSidesOf } from '../teams/fought-bouts';
import { ownBoutSide, ownBoutsFilter } from './own-bout-side';
import { resolveDutyWindows } from '../schedule/duty-windows';
import { fightSpans } from './fight-spans';
import { resolveMatchLengths, type MatchLengthInput } from '../schedule/match-lengths';
import { resolveNextBoutEnds, type BoutRef } from '../schedule/next-bout-end';
import { plannedLengthOf } from '../schedule/planned-length';
import type { PoolTier } from '@myclash/types/tournament-format';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';

export interface ScheduleMatch {
  id: string;
  /** The bout's code (`LSW-P4-M01`), never its stored label (`L1-PD-M01`). */
  roundCode: string;
  status: string;
  scheduledAt: string | null;
  /** The Match's planned length in minutes, from the Event's planner sheet or
   *  the Match's own override (ADR-018). Null when the sheet cannot be read. */
  durationMinutes: number | null;
  /** Where the bout ends when `durationMinutes` is null: the next bout on its
   *  piste that Event day, or the day's next break or admin bar — a FALLBACK
   *  only (`next-bout-end.ts`). Null when there is a length, and when nothing
   *  follows the bout that day. */
  fallbackEndsAt: string | null;
  /** The other side: a Person's name, or a team's. */
  opponentName: string | null;
  opponentClub: string | null;
  /** Her team, when she fights this bout as a member of one (a Slot holder or a Reserve, ruling
   *  1106): then her side, scores and result are the team's. Null for her own bout. */
  teamName: string | null;
  redScore: number;
  blueScore: number;
  /** A series of duels' duels won (the round wins), and whether the bout's own copy runs one
   *  (slice 6, call 37): her pages print `boardOf`, never a duel bout's last duel. */
  redRoundWins: number;
  blueRoundWins: number;
  duels: boolean;
  /** The current duel and the phase's count of duels (null on a bout of no duels): the
   *  assistant's `my_schedule` says a running duel bout's "duel N of M" (call 44). */
  currentRound: number;
  duelCount: number | null;
  /** Result from THIS person's side, or null while unfinished. Derived
   *  server-side from the stored winner, by side key, because the client knows
   *  only which side it is on, and the recorded winner is authoritative over
   *  the scores — see `deriveMatchOutcome`. */
  outcome: 'win' | 'loss' | 'draw' | null;
  isRed: boolean;
  /**
   * The tournament's configured fighter-side colour tokens. Carried per match
   * because a person's schedule can span tournaments with different palettes.
   * The client resolves tokens to hex via `sideStyle`.
   */
  sideColors: SideColors;
  /** The Pool this bout belongs to — the key into `PersonSchedule.poolSpans`. Null
   *  for a Swiss or bracket bout. */
  poolId: string | null;
  /** The pool round of that Pool (0313), whose own Pools bar its span ends with
   *  (`poolBarKey`); null for a Swiss or bracket bout. A page sent no round reads round 1. */
  poolRound: number | null;
  /** That Pool's level in a round with levels (S2 part 3), null otherwise. */
  poolTier: PoolTier | null;
  poolName: string | null;
  tournamentName: string | null;
  /** Tournament (competition) id — pairs with `phase` to key the scheduled
   *  programme block, so the schedule can show the block end instead of the
   *  last match's start. Null when the phase/tournament can't be resolved. */
  tournamentId: string | null;
  /** The Tournament's address: "Show all" on the guest page reads its Pools with it. */
  tournamentSlug: string | null;
  /** Coarse programme phase for block lookup — the PROGRAMME taxonomy, which
   *  gained `swiss` as a 4th token in 0164. The key is
   *  `${tournamentId}:${phase}`, so collapsing swiss onto 'bracket' pointed a
   *  Swiss bout at the Bracket block's end time, or at no block at all.
   *  Mirrors the generated `— Pools` / `— Swiss` / `— Bracket` blocks. */
  phase: 'pool' | 'swiss' | 'bracket' | null;
  /** The bout's phase — the key into `PersonSchedule.phaseSpans` for a bracket or Swiss bout. */
  phaseId: string;
  liceName: string | null;
}

export interface RefereeSlot {
  /** referee_assignments.id — stable render key. `matchId` is '' for every
   *  pool-/lice-scoped row, so it cannot serve as one. */
  id: string;
  matchId: string;
  /** The bout's code (`LSW-P4-M01`), never its stored label (`L1-PD-M01`). */
  roundCode: string;
  scheduledAt: string | null;
  /** The duty's planned window, worked out from the Matches it covers: its own
   *  Match, or its Pool's placed Matches (ADR-017). Null when nothing is placed;
   *  `endsAt` also null when the Event's planner sheet cannot be read and a
   *  Match it covers has no next bout to end at. */
  startsAt: string | null;
  endsAt: string | null;
  role: string;
  poolName: string | null;
  poolId: string | null;
  tournamentName: string | null;
  tournamentSlug: string | null;
  liceName: string | null;
  /** 'pool' | 'bracket' | 'swiss' | null */
  matchKind: string | null;
  /** Which round, for matchKind === 'bracket': `SF`, `GF`, `LB2` (`roundTokenLabel`). */
  roundToken: string | null;
  /** Which Swiss round, for matchKind === 'swiss'. Null otherwise. Without it
   *  every Swiss duty of a tournament collapses into one card. */
  swissRound: number | null;
  /** Bracket slot id for bracket matches (null for pool/swiss). */
  bracketSlotId: string | null;
  skillName: string | null;
  skillColor: string | null;
  /** For a pool-/lice-scoped assignment (a whole-pool role like "Déclarant"),
   *  the number of matches in the pool the person covers — so the card shows the
   *  real bout count rather than "1". Null for per-match assignments. */
  poolMatchCount: number | null;
}

/**
 * One of the fighter's Pools, from its earliest placed Match to the later of the
 * planned end of its last, whoever fights them, and the end of the Pool's
 * programme bar (operator, 2026-11-27). A fighter is busy for the whole of it, not
 * only their own bouts (ADR-017's hull; operator, 2026-09-17). Null times where
 * nothing is placed or the span could not be worked out.
 */
export interface PoolSpan {
  poolId: string;
  poolName: string | null;
  tournamentName: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

/**
 * One of the fighter's bracket or Swiss phases (operator, 2026-11-23): busy from the phase's
 * earliest placed Match, whoever fights it, to the planned end of its last — or, in a bracket, to
 * the end of their last bout once they are out (`eliminationEnd`, `@myclash/schedule-core`). Null times
 * where nothing is placed or the span could not be worked out.
 */
export interface PhaseSpan {
  phaseId: string;
  kind: 'bracket' | 'swiss';
  tournamentName: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

export interface PersonSchedule {
  personId: string;
  /**
   * The event's IANA zone. Every instant below is UTC, and the client groups
   * them into days — which is only correct on the event's clock. Without this
   * the client fell back to the UTC day, so a fighter at an event west of UTC
   * saw an afternoon bout filed under tomorrow.
   */
  timezone: string;
  matches: ScheduleMatch[];
  /** The Pools of `matches`, one entry each; none for a Pool whose every bout of hers is voided.
   *  A voided bout takes no part in any span (`fight-spans.ts`). */
  poolSpans: PoolSpan[];
  /** The bracket and Swiss phases of `matches`, one entry each, on the same rule. */
  phaseSpans: PhaseSpan[];
  refereeSlots: RefereeSlot[];
  workshops: WorkshopEnrollment[] | null; // null = hidden by privacy
  /** The sessions the person teaches. Null = hidden by the same privacy choice as `workshops`
   *  (ruling 132 hides a person's Workshops whether they attend or teach them). */
  teaching: WorkshopTeachingSession[] | null;
  /** Sessions whose instructor refused the person: their own read only (ruling 236). */
  refusedWorkshopIds: string[];
}

/** A fighter's bout's phase, as `fetchMatches` embeds it. */
type FighterBoutPhase = {
  type?: string | null;
  /** The pool round of a Pool phase (0313); 1 for any other. */
  round?: number | null;
  tournaments: {
    id: string;
    name: string;
    slug?: string | null;
    scoring_config_json?: unknown;
    status?: string;
  } | null;
} | null;

@Injectable()
export class PublicScheduleService {
  private readonly logger = new Logger(PublicScheduleService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly privacy: PrivacyService,
    private readonly orgs: OrganizationsService,
  ) {}

  /**
   * The @Public door. Two checks, both before any read of the schedule:
   *
   * - the Event must be one the caller may see — the gate the public grid uses,
   *   so a draft Event's roster is not one request away for anyone holding ids;
   * - the person must be in THAT Event. The bout read finds registrations by
   *   person alone and `persons` is event-scoped, so without this a draft
   *   Event's fighter was readable under any open Event's id.
   *
   * A person of another Event gets the answer an unknown person gets, so the
   * route confirms nobody; so does a person entered only in a draft Tournament,
   * for an outsider (ruling 129). Both checks are the person page's own
   * (`readEventPerson`), so the header, the schedule, a follow and the guest sign-in agree.
   *
   * Who the viewer is (it unhides the workshops a person hid, for that person
   * only) is asked after both checks: it costs a sign-in lookup or a guest
   * session read, and a refused request needs neither.
   */
  async getPublicSchedule(
    eventId: string,
    personId: string,
    resolveViewerPersonId: () => Promise<string | null>,
    reader: PublicReader,
  ): Promise<PersonSchedule> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    await readEventPerson(deps, eventId, personId, reader, 'id');
    return this.getSchedule(eventId, personId, await resolveViewerPersonId());
  }

  async getSchedule(
    eventId: string,
    personId: string,
    requesterPersonId: string | null,
  ): Promise<PersonSchedule> {
    // Duties and taught sessions both key on the global person: read it once, for both.
    const globalPersonId = this.fetchGlobalPersonId(personId);
    const [fights, refereeSlots, showWorkshops, timezone] = await Promise.all([
      this.fetchFights(eventId, personId),
      globalPersonId.then((id) => (id ? this.fetchRefereeSlots(eventId, personId, id) : [])),
      this.privacy.canSeeWorkshops(personId, requesterPersonId),
      this.fetchTimezone(eventId),
    ]);

    if (!showWorkshops) {
      const hidden = { workshops: null, teaching: null, refusedWorkshopIds: [] };
      return { personId, timezone, ...fights, refereeSlots, ...hidden };
    }
    // A waitlist place and a refusal are the person's own business (rulings 235, 236).
    const own = requesterPersonId === personId;
    const db = this.supabase.service;
    const [booked, teaching] = await Promise.all([
      readPersonWorkshops(db, personId, own, (ids) =>
        this.privacy.hiddenWorkshopGlobalPersonIds(ids),
      ),
      // A person linked to no global person (a guest's roster row) teaches nothing.
      globalPersonId.then((id) => (id ? readPersonTeaching(db, eventId, id, own) : [])),
    ]);
    return { personId, timezone, ...fights, refereeSlots, ...booked, teaching };
  }

  /**
   * `referee_assignments` and `workshop_instructors` key on `global_persons.id`; the routes take
   * the event-scoped `persons.id`. An unlinked person (null) holds neither. A failed read throws:
   * a null would read as "no duty, no class", and her schedule would clash with nothing.
   */
  private async fetchGlobalPersonId(personId: string): Promise<string | null> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('global_person_id')
      .eq('id', personId)
      .maybeSingle();
    if (error) throw new Error(`The person ${personId} could not be read: ${error.message}`);
    return (data as { global_person_id: string | null } | null)?.global_person_id ?? null;
  }

  /**
   * The fighter's bouts, then the spans of their Pools and of their bracket and Swiss phases —
   * after, because the bouts name them, and still alongside the duty read rather than behind it.
   * Published bouts only name one: `fetchMatches` dropped the rest.
   */
  private async fetchFights(
    eventId: string,
    personId: string,
  ): Promise<Pick<PersonSchedule, 'matches' | 'poolSpans' | 'phaseSpans'>> {
    const matches = await this.fetchMatches(eventId, personId);
    const spans = await fightSpans(this.supabase.service, this.logger, eventId, matches);
    return { matches, ...spans };
  }

  /**
   * `events.timezone` is `NOT NULL DEFAULT 'Europe/Paris'` (migration 0102), so
   * the fallback only fires when the row is unreadable — in which case a wrong
   * day heading is a better failure than an empty schedule.
   */
  private async fetchTimezone(eventId: string): Promise<string> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('timezone')
      .eq('id', eventId)
      .maybeSingle();
    if (error) reportDatabaseFault('the read of events', error, 'persons/schedule');
    return (data as { timezone?: string | null } | null)?.timezone ?? DEFAULT_EVENT_TIMEZONE;
  }

  // ── Private fetchers ─────────────────────────────────────────────────────────

  /**
   * What makes a bout hers: her Registrations, her live seats in teams (call 10) and the team bouts
   * she fought, the last two from one read of her rows (`boutsFoughtBy`). `persons` is
   * event-scoped, so all are this Event's.
   *
   * A team bout that ends between these reads and the read of her bouts is finished there and not
   * yet fought here: it is off her page until the next read.
   */
  private async fetchEntries(personId: string): Promise<OwnEntries> {
    const db = this.supabase.service;
    const unreadable = (what: string) => (err: unknown) => {
      const why = err instanceof Error ? err.message : String(err);
      throw new Error(`The ${what} of person ${personId} could not be read: ${why}`);
    };
    const [{ data: regs, error: regsError }, { liveSeats, fought }] = await Promise.all([
      db.from('registrations').select('id, tournament_id').eq('person_id', personId),
      boutsFoughtBy(db, [personId]).catch(unreadable('team seats and bouts')),
    ]);
    if (regsError) {
      throw new Error(`The entries of person ${personId} could not be read: ${regsError.message}`);
    }
    return {
      registrationIds: ((regs ?? []) as Array<{ id: string }>).map((r) => r.id),
      liveTeamIds: liveSeats.map((s) => s.teamId),
      foughtTeams: new Map((fought.get(personId) ?? []).map((b) => [b.matchId, b.teamId])),
    };
  }

  /**
   * The person's bouts. A failed read throws (rulings 461, 1138): read as "no bouts", her day
   * would show free.
   */
  private async fetchMatches(eventId: string, personId: string): Promise<ScheduleMatch[]> {
    const db = this.supabase.service;
    const entries = await this.fetchEntries(personId);
    const { registrationIds, liveTeamIds, foughtTeams } = entries;
    const filter = ownBoutsFilter(registrationIds, liveTeamIds, [...foughtTeams.keys()]);
    if (filter === null) return [];

    // One read for both kinds of side, so the database keeps the order.
    const { data: matches, error: matchesError } = await db
      .from('matches')
      .select(
        `
        id, match_number_label, status, scheduled_at, phase_id, pool_id, lice_id, planned_duration_override_minutes,
        red_score, blue_score, winner_registration_id, winner_team_id, end_reason,
        ${LIST_BOARD_ROUNDS}, ${LIST_BOARD_RULES},
        red_registration_id, blue_registration_id, red_team_id, blue_team_id,
        ${TEAM_SIDE_EMBEDS},
        pools ( name, tier, sort_order ),
        lices ( name ),
        bracket_slots ( round ),
        swiss_rounds ( round_number ),
        phases ( type, round, config_json, tournaments ( id, name, slug, scoring_config_json, status, weapon ) )
      `,
      )
      .or(filter)
      .order('scheduled_at', { ascending: true });
    if (matchesError) {
      throw new Error(`The bouts of person ${personId} could not be read: ${matchesError.message}`);
    }

    const mapped = ((matches ?? []) as Array<Record<string, unknown>>).flatMap((m) => {
      const own = ownSidesOf(m, entries);
      // A finished bout of her team that she did not fight is read, and is not hers (ruling 1182).
      if (!memberBoutKept(m, own)) return [];
      const side = ownBoutSide(m, own);
      const pool = m['pools'] as { name: string; tier: PoolTier | null } | null;
      const lice = m['lices'] as { name: string } | null;
      const phase = m['phases'] as FighterBoutPhase;
      if (!PUBLIC_TOURNAMENT_STATUSES.has(phase?.tournaments?.status ?? '')) return [];

      const phaseType = phase?.type ?? null;
      const { redRoundWins, blueRoundWins, duels, currentRound, duelCount } = listBoardOf(m);
      return [
        {
          id: m['id'] as string,
          roundCode: roundCodeFromMatchRow(m),
          status: m['status'] as string,
          scheduledAt: (m['scheduled_at'] as string | null) ?? null,
          endInput: {
            id: m['id'] as string,
            phaseId: m['phase_id'] as string,
            liceId: (m['lice_id'] as string | null) ?? null,
            scheduledAt: (m['scheduled_at'] as string | null) ?? null,
            plannedDurationOverrideMinutes:
              (m['planned_duration_override_minutes'] as number | null) ?? null,
          },
          opponentRegId: side.opponentRegistrationId,
          opponentTeamName: side.opponentTeamName,
          teamName: side.teamName,
          redScore: (m['red_score'] as number) ?? 0,
          blueScore: (m['blue_score'] as number) ?? 0,
          redRoundWins,
          blueRoundWins,
          duels,
          currentRound,
          duelCount,
          // Decided HERE, not by the page. The client only knows which side it
          // is on; the server knows the side keys, and the recorded winner is
          // authoritative over the scores — a forfeit or a referee_decision
          // override can award the bout to the side behind on points. The page
          // compared the two numbers, so it showed a loss for every such win
          // and, having no third branch, for every draw too.
          outcome: side.outcome,
          isRed: side.isRed,
          poolId: (m['pool_id'] as string | null) ?? null,
          poolRound: m['pool_id'] ? (phase?.round ?? 1) : null,
          poolTier: pool?.tier ?? null,
          poolName: pool?.name ?? null,
          tournamentName: phase?.tournaments?.name ?? null,
          tournamentId: phase?.tournaments?.id ?? null,
          tournamentSlug: phase?.tournaments?.slug ?? null,
          // Per-ITEM, not per-response: one person's schedule spans tournaments,
          // and each configures its own side colours.
          sideColors: sideColorsFromScoringConfig(phase?.tournaments?.scoring_config_json),
          phase: (phaseType === 'pool'
            ? 'pool'
            : phaseType === 'swiss'
              ? 'swiss'
              : phaseType
                ? 'bracket'
                : null) as 'pool' | 'swiss' | 'bracket' | null,
          phaseId: m['phase_id'] as string,
          liceName: lice?.name ?? null,
        },
      ];
    });

    // Resolve opponent display names in one batched lookup (the side the
    // viewer is NOT registered on). Finishes the T-608 follow-up.
    const opponentNames = await this.resolveRegistrationNames(
      personId,
      mapped.map((x) => x.opponentRegId).filter((id): id is string => Boolean(id)),
    );

    // Published Matches only: the unpublished ones were dropped above.
    const endOf = await this.boutEnds(
      eventId,
      mapped.map((x) => x.endInput),
    );

    return mapped.map(({ opponentRegId, opponentTeamName, endInput, ...rest }) => ({
      ...rest,
      ...endOf(endInput.id),
      // A team side is named by its team; a Registration by its Person, read above.
      opponentName:
        opponentTeamName ?? (opponentRegId ? (opponentNames.get(opponentRegId) ?? null) : null),
      opponentClub: null,
    }));
  }

  /**
   * How each bout ends: its planned length — or, when the Event's sheet cannot
   * be read, at its next bout, a fallback only (`next-bout-end.ts`). Never both.
   */
  private async boutEnds(
    eventId: string,
    bouts: Array<MatchLengthInput & BoutRef>,
  ): Promise<(id: string) => Pick<ScheduleMatch, 'durationMinutes' | 'fallbackEndsAt'>> {
    const lengths = await this.plannedLengths(eventId, bouts);
    if (lengths) {
      return (id) => ({ durationMinutes: plannedLengthOf(lengths, id), fallbackEndsAt: null });
    }
    const next = await resolveNextBoutEnds(this.supabase.service, this.logger, eventId, bouts);
    return (id) => ({ durationMinutes: null, fallbackEndsAt: next.get(id) ?? null });
  }

  /**
   * Each Match's planned length, or null for all of them when the Event's sheet
   * cannot be read — the rest of the schedule still renders, and the log says why.
   */
  private async plannedLengths(
    eventId: string,
    inputs: MatchLengthInput[],
  ): Promise<Map<string, number> | null> {
    try {
      return await resolveMatchLengths(this.supabase.service, eventId, inputs);
    } catch (err) {
      this.logger.warn(
        `Planned lengths unreadable for event ${eventId}; every Match length on this schedule is unknown: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  /**
   * Batched registration_id → "Given Family" (falls back to global display name). A failed read
   * throws (ruling 1138): read as "no names", every opponent of her bouts showed as unknown.
   */
  private async resolveRegistrationNames(
    personId: string,
    regIds: string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(regIds)];
    if (unique.length === 0) return new Map();
    const { data, error } = await this.supabase.service
      .from('registrations')
      .select('id, persons ( given_name, family_name, global_persons ( display_name ) )')
      .in('id', unique);
    if (error) {
      throw new Error(`The opponents of person ${personId} could not be read: ${error.message}`);
    }
    const rows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    const map = new Map<string, string>();
    for (const r of rows) {
      const personRaw = r['persons'];
      const person = (Array.isArray(personRaw) ? personRaw[0] : personRaw) as Record<
        string,
        unknown
      > | null;
      if (!person) continue;
      const given = ((person['given_name'] as string | null) ?? '').trim();
      const family = ((person['family_name'] as string | null) ?? '').trim();
      const gpRaw = person['global_persons'];
      const gp = (Array.isArray(gpRaw) ? gpRaw[0] : gpRaw) as { display_name?: string } | null;
      const name = `${given} ${family}`.trim() || (gp?.display_name ?? '').trim();
      if (name) map.set(String(r['id']), name);
    }
    return map;
  }

  /**
   * Post-0063: referee_assignments keys on global_persons.id (`fetchGlobalPersonId`). A failed read
   * throws (ruling 1138): read as "no duty", her day showed free and "Next up" never said it was
   * partial.
   */
  private async fetchRefereeSlots(
    eventId: string,
    personId: string,
    globalPersonId: string,
  ): Promise<RefereeSlot[]> {
    // Embed the match (match-scoped rows) AND the assignment's own pool/lice
    // (pool-/lice-scoped rows that carry no match — e.g. a pool "Déclarant").
    const { data, error } = await this.supabase.service
      .from('referee_assignments')
      .select(
        `
        id, role, pool_id, match_id,
        pools ( id, name, phases ( type, config_json, tournaments ( name, slug, status ) ) ),
        lices ( name ),
        matches (
          id, match_number_label, scheduled_at, bracket_slot_id,
          pools ( id, name, sort_order ),
          lices ( name ),
          bracket_slots ( round ),
          swiss_rounds ( round_number ),
          phases ( type, config_json, tournaments ( name, slug, status, weapon ) )
        )
      `,
      )
      .eq('person_id', globalPersonId)
      .eq('event_id', eventId);

    if (error) {
      throw new Error(
        `The referee duties of person ${personId} could not be read for event ${eventId}: ${error.message}`,
      );
    }
    if (!data) return [];

    type PhaseEmbed = {
      type?: string | null;
      config_json?: Record<string, unknown> | null;
      tournaments: { name?: string; slug?: string; status?: string } | null;
    } | null;

    // Carry phaseType/phaseConfig alongside each slot for the match-kind derivation
    // below; they're stripped from the returned RefereeSlot.
    // `duty` is the row's OWN scope, not the merged pool below: a Match-scoped
    // duty whose Match sits in a Pool covers that Match, not the Pool.
    type RawSlot = RefereeSlot & {
      phaseType: string | null;
      phaseConfig: Record<string, unknown> | null;
      duty: { matchId: string | null; poolId: string | null };
    };
    const raw: RawSlot[] = (data as Array<Record<string, unknown>>).flatMap((a) => {
      const match = a['matches'] as Record<string, unknown> | null;
      const matchPool = match?.['pools'] as { id?: string; name?: string } | null;
      const matchLice = match?.['lices'] as { name?: string } | null;
      const matchPhase = match?.['phases'] as PhaseEmbed;
      // Direct assignment-scoped embeds (only set when scope_type is pool/lice).
      const directPool = a['pools'] as { id?: string; name?: string; phases?: PhaseEmbed } | null;
      const directLice = a['lices'] as { name?: string } | null;
      const poolPhase = (directPool?.phases as PhaseEmbed) ?? null;

      // Prefer the match, else fall back to the assignment's own pool/lice.
      const phase = matchPhase ?? poolPhase;
      const pool = matchPool ?? directPool ?? null;
      const lice = matchLice ?? directLice ?? null;

      // Hide rows of a Tournament the public cannot see yet (operator ruling 91:
      // the Tournament status is the only switch). Rows with no resolvable phase
      // (rare) are kept rather than silently dropped.
      if (phase && !PUBLIC_TOURNAMENT_STATUSES.has(phase.tournaments?.status ?? '')) return [];

      return {
        id: String(a['id'] ?? ''),
        matchId: (match?.['id'] as string) ?? '',
        // A Pool- or lice-scoped duty covers no single bout: no code.
        roundCode: match ? roundCodeFromMatchRow(match) : '',
        scheduledAt: (match?.['scheduled_at'] as string | null) ?? null,
        startsAt: null,
        endsAt: null,
        role: a['role'] as string,
        poolName: pool?.name ?? null,
        poolId: (pool?.id as string | undefined) ?? (a['pool_id'] as string | null) ?? null,
        tournamentName: phase?.tournaments?.name ?? null,
        tournamentSlug: phase?.tournaments?.slug ?? null,
        liceName: lice?.name ?? null,
        matchKind: null,
        roundToken: null,
        swissRound: null,
        bracketSlotId: (match?.['bracket_slot_id'] as string | null) ?? null,
        skillName: null,
        skillColor: null,
        poolMatchCount: null,
        phaseType: (phase?.type as string | null) ?? null,
        phaseConfig: phase?.config_json ?? null,
        duty: {
          matchId: (a['match_id'] as string | null) ?? null,
          poolId: (a['pool_id'] as string | null) ?? null,
        },
      };
    });

    // After the visibility filter, so an unpublished Tournament leaks no time. Every
    // duty gets an answer; what could not be worked out is null, and logged.
    const windows = await resolveDutyWindows(
      this.supabase.service,
      this.logger,
      raw.map((slot) => ({ id: slot.id, eventId, ...slot.duty })),
    );
    for (const slot of raw) Object.assign(slot, windows.get(slot.id));

    // Match kind (pool / bracket round) — bracket round lives on bracket_slots.
    const slotIds = [...new Set(raw.map((s) => s.bracketSlotId).filter((x): x is string => !!x))];
    const roundBySlot = await fetchBracketRounds(this.supabase.service, slotIds);
    // Swiss round (match-scoped) — the number lives on swiss_rounds, so it
    // needs the same follow-up lookup the bracket round does.
    const swissRoundByMatch = await fetchSwissRounds(this.supabase.service, [
      ...new Set(raw.map((s) => s.matchId).filter((id): id is string => Boolean(id))),
    ]);
    for (const s of raw) {
      const round = s.bracketSlotId ? (roundBySlot.get(s.bracketSlotId) ?? null) : null;
      const { kind, roundToken, swissRound } = computeMatchKind(
        s.phaseType,
        round,
        s.phaseConfig,
        s.matchId ? (swissRoundByMatch.get(s.matchId) ?? null) : null,
      );
      s.matchKind = kind;
      s.roundToken = roundToken;
      s.swissRound = swissRound;
    }

    // Pool-scoped assignments (no match) carry no direct lice and no match count.
    // From the pool's matches, borrow a representative lice (mirrors the /me
    // overview) and count the bouts the whole-pool role covers.
    const scopePools = [
      ...new Set(raw.filter((s) => !s.matchId && s.poolId).map((s) => s.poolId as string)),
    ];
    if (scopePools.length > 0) {
      const { data: pm, error: pmError } = await this.supabase.service
        .from('matches')
        .select('pool_id, lices ( name )')
        .in('pool_id', scopePools);
      if (pmError) throw databaseFailed('the read of matches', pmError);
      const byPool = new Map<string, { liceName: string | null; count: number }>();
      for (const m of Array.isArray(pm) ? (pm as Array<Record<string, unknown>>) : []) {
        const pid = String(m['pool_id']);
        const lice = m['lices'] as { name?: string } | null;
        const entry = byPool.get(pid) ?? { liceName: null, count: 0 };
        entry.count += 1;
        if (!entry.liceName && lice?.name) entry.liceName = lice.name;
        byPool.set(pid, entry);
      }
      for (const s of raw) {
        if (!s.matchId && s.poolId) {
          const v = byPool.get(s.poolId);
          if (v) {
            if (!s.liceName) s.liceName = v.liceName;
            s.poolMatchCount = v.count;
          }
        }
      }
    }

    // Enrich with the referee skill name + colour (role holds referee_skills.id).
    const roleIds = [...new Set(raw.map((s) => s.role).filter((x): x is string => !!x))];
    if (roleIds.length > 0) {
      const { data: skills, error: skillsError } = await this.supabase.service
        .from('referee_skills')
        .select('id, name, color')
        .in('id', roleIds);
      if (skillsError) throw databaseFailed('the read of referee_skills', skillsError);
      const byId = new Map<string, { name: string; color: string }>();
      for (const s of Array.isArray(skills) ? (skills as Array<Record<string, unknown>>) : []) {
        byId.set(String(s['id']), {
          name: String(s['name'] ?? ''),
          color: String(s['color'] ?? ''),
        });
      }
      for (const slot of raw) {
        const sk = byId.get(slot.role);
        if (sk) {
          slot.skillName = sk.name;
          slot.skillColor = sk.color;
        }
      }
    }

    // Chronological, undated last. The key is the match's `scheduled_at` for a
    // match-scoped row and the duty's computed start for a pool-scoped one —
    // the same key the schedule view uses (`scheduledAt ?? startsAt`).
    const startMs = (s: RawSlot): number => {
      const iso = s.scheduledAt ?? s.startsAt;
      return iso ? new Date(iso).getTime() : Number.POSITIVE_INFINITY;
    };
    raw.sort((a, b) => startMs(a) - startMs(b));

    return raw.map((s): RefereeSlot => ({
      id: s.id,
      matchId: s.matchId,
      roundCode: s.roundCode,
      scheduledAt: s.scheduledAt,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      role: s.role,
      poolName: s.poolName,
      poolId: s.poolId,
      tournamentName: s.tournamentName,
      tournamentSlug: s.tournamentSlug,
      liceName: s.liceName,
      matchKind: s.matchKind,
      roundToken: s.roundToken,
      swissRound: s.swissRound,
      bracketSlotId: s.bracketSlotId,
      skillName: s.skillName,
      skillColor: s.skillColor,
      poolMatchCount: s.poolMatchCount,
    }));
  }
}
