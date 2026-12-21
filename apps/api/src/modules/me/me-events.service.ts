/**
 * me-events.service.ts
 *
 * Cross-event aggregation for the redesigned personal space (/me):
 *   - listMyEvents(reader): one entry per event the user touches (competitor,
 *     referee, or workshop participant), with the event's tournaments (flagging
 *     the ones the user is registered in + their pool/seed/bib), the referee
 *     tournament/pool, and lightweight counts.
 *   - getUpcoming(reader, limit): the next N time-ordered fights + referee slots
 *     across ALL the user's events, for the dashboard "Next up".
 *   Both leave out what the draft bar hides from the reader (ruling 164).
 *   - listOrganisedEvents(userId): the Events of her clubs where she is an editor or above, for
 *     Claude's list of her Events only (ruling 1044); test Events included.
 *
 * Identity chain (reused project-wide):
 *   global_persons.claimed_by_user_id → per-event `persons` (event-scoped) for
 *   registrations + workshop_enrollments; global_persons.id for referee_assignments.
 *
 * NOTE: `workshop_enrollments.user_id` holds the EVENT-SCOPED persons.id (see
 * workshops/enrollment.service.ts), NOT the auth user id.
 */

import { Injectable, Logger } from '@nestjs/common';
import { LAST_ROUND_POOL_SELECT, lastRoundSeats } from '../phases/last-round-pool';
import type { PoolTier } from '@myclash/types/tournament-format';
import {
  asEventKind,
  asPhotoMode,
  isPubliclyVisible,
  rolesAtLeast,
  type EventKind,
  type PhotoMode,
} from '@myclash/types';
import { sideKey } from '@myclash/types/side-key';
import { MANAGE_EVENT_ROLE } from '../../common/auth/event-authz';
import {
  type CompetitionEvent,
  type PublicReader,
  visibleTournaments,
} from '../../common/auth/competition-visibility';
import { knownRosterRows, readableEvents } from '../../common/auth/hidden-entrants';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { type PersonSchedule, PublicScheduleService } from '../persons/public-schedule.service';
// A zod schema, not a provider — plain file import, no module edge.
import { parseSwissConfig } from '../swiss/dto/swiss-config.dto';
import { computeMatchKind, fetchBracketRounds, fetchSwissRounds } from '../persons/match-kind.util';
import { resolveDutyWindows } from '../schedule/duty-windows';
import { inStartOrder } from '../workshops/session-order';
import { sidesOf } from '../matches/bout-sides';
import { ownBoutsFilter } from '../persons/own-bout-side';
import { ownSidesOf } from '../teams/fought-bouts';
import { readEachEventApart } from './upcoming-apart';
import { type MySeat, readMySeats } from './my-team-seats';

type Row = Record<string, unknown>;

export interface MyEventInfo {
  id: string;
  slug: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  status: string;
  timezone: string | null;
  /**
   * Drives the "Club event" tag in the personal space. Never 'test' there — see mapEvent. Only
   * `listOrganisedEvents`, Claude's list, keeps a test Event (ruling 1044).
   */
  kind: EventKind;
  /**
   * The Event's photo mode, for the personal space's Photos tab (slice 6). Null when unknown, and
   * from the workshop-history reads, which do not ask for it.
   */
  photoMode: PhotoMode | null;
}

export interface MyEventTournament {
  id: string;
  slug: string;
  name: string;
  weapon: string | null;
  registered: boolean;
  registrationId: string | null;
  poolName: string | null;
  /** Her own Pool's level in a round with levels (S2 part 3); null otherwise, and for a team seat. */
  poolTier: PoolTier | null;
  /**
   * Swiss progress for this fighter's tournament: how many rounds are done out
   * of how many are configured. Null when the tournament has no Swiss phase.
   *
   * Deliberately NOT their points. Swiss points are `SwissStandingsService`'s
   * to compute — recomputing them here from the raw rounds would make a second
   * owner of the scoring, and this is a cross-event list that would pay for a
   * ruleset run per tournament to show one number the standings already show.
   */
  swissRoundsCompleted: number | null;
  swissRoundCount: number | null;
  seed: number | null;
  bibNumber: number | null;
  /**
   * Her team, in a team Tournament she holds a live seat in, or fought in and left (`registered`
   * is then true, with no `registrationId`). `position` is her Slot, the one she held for a team she
   * left; null for a Reserve. Null for a Fighter's entry.
   */
  team: { id: string; name: string; position: number | null } | null;
}

export interface MyEventRefereeOf {
  /** referee_assignments.id — stable render key (the row has no other identity:
   *  a pool "Déclarant" carries no match id, so two pool duties would collide). */
  id: string;
  tournamentName: string | null;
  poolName: string | null;
  role: string | null;
  /**
   * The caller's own name, as the public pages write a referee's: two people may hold one role, and
   * "You" goes on one of them. Null when no name is known.
   */
  refereeName: string | null;
  skillName: string | null;
  skillColor: string | null;
  liceName: string | null;
  venueName: string | null;
  /** 'pool' | 'play_in' | 'final' | 'semi_final' | 'quarter_final' | 'round_of' | 'swiss' | null */
  matchKind: string | null;
  /** fighter count for matchKind === 'round_of' (e.g. 16) */
  roundOfCount: number | null;
  /** Which Swiss round, for matchKind === 'swiss'. Null otherwise. */
  swissRound: number | null;
  /** Bracket slot id for match-scoped assignments (null for pool/lice/swiss).
   *  Personal-space self-highlight key: matches BracketSlot.id on the bracket. */
  bracketSlotId: string | null;
  /** The duty's planned window, worked out from the Matches it covers: its own
   *  Match, or its Pool's placed Matches (ADR-017). Null when nothing is placed;
   *  `endsAt` also null when the Event's planner sheet cannot be read. */
  startsAt: string | null;
  endsAt: string | null;
}

/** A workshop the signed-in user TEACHES at the event (workshop_instructors lead).
 *  Compact, mirrors the attending `WorkshopEnrollment` shape so the /me overview
 *  can render teaching + attending workshops with the same card. */
export interface MyEventWorkshopTeaching {
  /** Parent workshop id. */
  workshopId: string;
  /** The session taught; one row per session. Null: the Workshop has no session yet. */
  sessionId: string | null;
  workshopSlug: string | null;
  workshopName: string;
  sessionStart: string | null;
  sessionEnd: string | null;
  location: string | null;
  /** The session was cancelled: shown struck through (ruling 526). */
  sessionCancelled: boolean;
}

export interface MyEvent {
  event: MyEventInfo;
  roles: {
    isCompetitor: boolean;
    isReferee: boolean;
    isWorkshopParticipant: boolean;
    isInstructor: boolean;
  };
  tournaments: MyEventTournament[];
  refereeOf: MyEventRefereeOf[];
  /** Workshops the user teaches at this event (empty for roster-only instructors). */
  workshopsTeaching: MyEventWorkshopTeaching[];
  counts: { matches: number; refereeSlots: number; workshops: number };
}

/** An Event of a club where the caller is an editor or above, with its Tournaments (ruling 1044). */
export interface OrganisedEvent {
  event: MyEventInfo;
  tournaments: { slug: string; name: string; weapon: string | null }[];
}

/** The order of a list of Events: live (`running`, `published`) first, then the newest start. */
export function byLiveThenNewest(a: MyEventInfo, b: MyEventInfo): number {
  const liveA = a.status === 'running' || a.status === 'published' ? 0 : 1;
  const liveB = b.status === 'running' || b.status === 'published' ? 0 : 1;
  if (liveA !== liveB) return liveA - liveB;
  return (b.startDate ?? '').localeCompare(a.startDate ?? '');
}

export interface UpcomingItem {
  kind: 'fight' | 'referee';
  eventId: string;
  eventSlug: string;
  eventName: string;
  eventTimezone: string | null;
  scheduledAt: string;
  matchId: string;
  /** The bout's code (`LSW-P4-M01`); '' for a Pool-scoped duty. */
  roundCode: string;
  tournamentName: string | null;
  poolName: string | null;
  liceName: string | null;
  opponentName: string | null;
  /** Her team, for a bout she fights as a member of one (`ScheduleMatch.teamName`); else null. */
  teamName: string | null;
  isRed: boolean | null;
  role: string | null;
}

/** "Next up": her soonest items, and whether an Event of hers could not be read (ruling 1143). */
export interface UpcomingAnswer {
  items: UpcomingItem[];
  partial: boolean;
}

/**
 * A single attended workshop, shaped to the web-public `WorkshopListItem`
 * contract (WorkshopCard.tsx) so the personal Workshop profile can render it
 * with the shared card. `sessions` carries only the session the user enrolled
 * in (its date drives the card); `confirmedCount` is 0 (unused on this surface).
 */
export interface WorkshopHistoryWorkshop {
  id: string;
  slug: string;
  title: string;
  shortDescription: string | null;
  descriptionMd: string | null;
  category: string | null;
  level: string | null;
  weapon: string | null;
  language: string | null;
  color: string | null;
  coverImageUrl: string | null;
  capacity: number | null;
  /** The waiting-list switch (0280): the card shape the pages share carries it. */
  waitlistEnabled: boolean;
  durationMinutes: number | null;
  sessions: Array<{
    id: string;
    startsAt: string | null;
    endsAt: string | null;
    locationLabel: string | null;
    venue: { name: string } | null;
    area: { name: string } | null;
    capacity: number | null;
    confirmedCount: number;
    status: string | null;
  }>;
  instructors: Array<{ globalPersonId: string | null; displayName: string }>;
}

export interface WorkshopHistoryGroup {
  event: {
    id: string;
    slug: string;
    name: string;
    timezone: string | null;
    startDate: string | null;
  };
  workshops: WorkshopHistoryWorkshop[];
}

/** A session of a workshop the signed-in instructor teaches, with live counts. */
export interface InstructorWorkshopSession {
  id: string;
  startsAt: string | null;
  endsAt: string | null;
  status: string | null;
  locationLabel: string | null;
  venue: { name: string } | null;
  area: { name: string } | null;
  capacity: number | null;
  confirmedCount: number;
  waitlistCount: number;
}

export interface InstructorWorkshop {
  id: string;
  slug: string;
  title: string;
  shortDescription: string | null;
  /** What a learner should know or bring: the instructor edits it here (ruling 557). */
  prerequisites: string | null;
  descriptionMd: string | null;
  category: string | null;
  level: string | null;
  weapon: string | null;
  language: string | null;
  color: string | null;
  coverImageUrl: string | null;
  capacity: number | null;
  /** The waiting-list switch: the instructor flips it here (0280). */
  waitlistEnabled: boolean;
  durationMinutes: number | null;
  sessions: InstructorWorkshopSession[];
  instructors: Array<{ globalPersonId: string | null; displayName: string }>;
}

export interface InstructorWorkshopGroup {
  event: {
    id: string;
    slug: string;
    name: string;
    timezone: string | null;
    startDate: string | null;
  };
  workshops: InstructorWorkshop[];
  /** The caller's own profile: the line of each Workshop they write their details on (558). */
  myGlobalPersonId: string;
}

/** A Global Person's name as the public pages write a referee's; null when there is none. */
function publicName(person: Row | null): string | null {
  const part = (key: string) => String(person?.[key] ?? '').trim();
  return `${part('given_name')} ${part('family_name')}`.trim() || null;
}

/** PostgREST embeds resolve to an object (1:1) or an array (1:N); normalise to one. */
function one<T = Row>(value: unknown): T | null {
  if (Array.isArray(value)) return (value[0] as T) ?? null;
  return (value as T) ?? null;
}

/** An `events` row as an Event of a list, whatever its kind: `mapEvent` is the filter. */
function toEventInfo(row: Row): MyEventInfo {
  return {
    id: String(row['id']),
    slug: String(row['slug']),
    name: String(row['name']),
    startDate: (row['start_date'] as string | null) ?? null,
    endDate: (row['end_date'] as string | null) ?? null,
    status: String(row['status'] ?? ''),
    timezone: (row['timezone'] as string | null) ?? null,
    kind: asEventKind(row['event_kind']),
    photoMode: asPhotoMode(row['photo_mode']),
  };
}

/** A Workshop's sessions embed (one-to-many since 0257: always an array), in start order. */
function workshopSessions(workshop: Row): Row[] {
  const embed = workshop['workshop_sessions'];
  return inStartOrder(
    Array.isArray(embed) ? (embed as Row[]) : [],
    (s) => s['starts_at'] as string | null,
  );
}

export interface MyLeagueGroup {
  groupKey: string;
  rank: number;
  totalPoints: number;
  participationCount: number;
  medalCount: number;
}

export interface MyLeague {
  leagueId: string;
  leagueName: string;
  leagueSlug: string;
  seasonYear: number;
  logoUrl: string | null;
  groups: MyLeagueGroup[];
}

interface EventTournament {
  id: string;
  eventId: string;
  slug: string;
  name: string;
  weapon: string | null;
  status: string;
}

@Injectable()
export class MeEventsService {
  private readonly logger = new Logger(MeEventsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly schedule: PublicScheduleService,
    private readonly orgs: OrganizationsService,
  ) {}

  // ── /me/leagues ───────────────────────────────────────────────────────────

  /** Every published+public league the signed-in fighter is ranked in, grouped
   *  by league (one entry per ranking_group_key the fighter appears in). Powers
   *  the personal-space "My leagues" surface + its self-highlighted classement. */
  async listMyLeagues(userId: string): Promise<{ fighterId: string | null; leagues: MyLeague[] }> {
    const fighterId = await this.resolveGlobalPersonId(userId);
    if (!fighterId) return { fighterId: null, leagues: [] };

    const { data } = await this.supabase.service
      .from('league_rankings')
      .select(
        'ranking_group_key, rank, total_points, participation_count, medal_count, leagues(id, name, slug, season_year, logo_url, public_visibility, status)',
      )
      .eq('global_person_id', fighterId);

    const rows = Array.isArray(data) ? (data as Row[]) : [];
    const byLeague = new Map<string, MyLeague>();
    for (const row of rows) {
      const league = one(row['leagues']);
      // Only leagues with a live public classement to open.
      if (!league || league['public_visibility'] !== true || league['status'] !== 'published') {
        continue;
      }
      const leagueId = String(league['id']);
      let entry = byLeague.get(leagueId);
      if (!entry) {
        entry = {
          leagueId,
          leagueName: String(league['name'] ?? ''),
          leagueSlug: String(league['slug'] ?? ''),
          seasonYear: Number(league['season_year'] ?? 0),
          logoUrl: (league['logo_url'] as string | null) ?? null,
          groups: [],
        };
        byLeague.set(leagueId, entry);
      }
      entry.groups.push({
        groupKey: String(row['ranking_group_key'] ?? ''),
        rank: Number(row['rank'] ?? 0),
        totalPoints: Number(row['total_points'] ?? 0),
        participationCount: Number(row['participation_count'] ?? 0),
        medalCount: Number(row['medal_count'] ?? 0),
      });
    }

    const bestRank = (league: MyLeague) => Math.min(...league.groups.map((g) => g.rank));
    return {
      fighterId,
      leagues: [...byLeague.values()]
        .map((league) => ({
          ...league,
          groups: [...league.groups].sort((a, b) => a.rank - b.rank),
        }))
        .sort((a, b) => b.seasonYear - a.seasonYear || bestRank(a) - bestRank(b)),
    };
  }

  // ── /me/events ────────────────────────────────────────────────────────────

  async listMyEvents(reader: PublicReader): Promise<MyEvent[]> {
    const [claimedPersons, globalPersonId] = await Promise.all([
      this.fetchClaimedPersons(reader.userId),
      this.resolveGlobalPersonId(reader.userId),
    ]);

    const personIds = claimedPersons.map((p) => p.id);

    const [refAssignments, workshopEvents, instructorEvents, registrations, seats] =
      await Promise.all([
        this.fetchRefereeAssignments(globalPersonId),
        this.fetchWorkshopEventIds(personIds),
        this.fetchInstructorEventIds(globalPersonId),
        this.fetchRegistrations(personIds),
        readMySeats(this.supabase.service, personIds),
      ]);

    // What of it she may see (ruling 164): an Event hidden from her is left out whatever ties
    // her to it, and so is a duty in a Tournament hidden from her.
    const visible = await this.readVisibleEvents(
      [
        ...claimedPersons.map((p) => p.event),
        ...refAssignments.map((a) => a.event),
        ...workshopEvents.values(),
        ...instructorEvents.events.values(),
      ],
      reader,
    );
    const shown = new Set([...visible.values()].flatMap((kept) => kept.map((t) => t.id)));

    // Build the event set (union of competitor / referee / workshop events).
    const events = new Map<string, MyEvent>();
    const ensure = (info: MyEventInfo | null): MyEvent | null => {
      if (!info || !visible.has(info.id)) return null;
      let entry = events.get(info.id);
      if (!entry) {
        entry = {
          event: info,
          roles: {
            isCompetitor: false,
            isReferee: false,
            isWorkshopParticipant: false,
            isInstructor: false,
          },
          tournaments: [],
          refereeOf: [],
          workshopsTeaching: [],
          counts: { matches: 0, refereeSlots: 0, workshops: 0 },
        };
        events.set(info.id, entry);
      }
      return entry;
    };

    for (const p of await this.knownClaims(claimedPersons, visible, reader)) ensure(p.event);
    for (const a of refAssignments) {
      if (a.tournamentId && !shown.has(a.tournamentId)) continue;
      const entry = ensure(a.event);
      if (!entry) continue;
      entry.roles.isReferee = true;
      entry.counts.refereeSlots += 1;
      entry.refereeOf.push({
        id: a.id,
        tournamentName: a.tournamentName,
        poolName: a.poolName,
        role: a.role,
        refereeName: a.refereeName,
        skillName: a.skillName,
        skillColor: a.skillColor,
        liceName: a.liceName,
        venueName: a.venueName,
        matchKind: a.matchKind,
        roundOfCount: a.roundOfCount,
        swissRound: a.swissRound,
        bracketSlotId: a.bracketSlotId,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
      });
    }
    for (const info of workshopEvents.values()) {
      const entry = ensure(info);
      if (!entry) continue;
      entry.roles.isWorkshopParticipant = true;
      entry.counts.workshops += 1;
    }
    for (const info of instructorEvents.events.values()) {
      const entry = ensure(info);
      if (!entry) continue;
      entry.roles.isInstructor = true;
      const taught = instructorEvents.workshopsByEvent.get(entry.event.id);
      if (taught && taught.length > 0) entry.workshopsTeaching = taught;
    }

    const listed = [...events.keys()].flatMap((id) => visible.get(id) ?? []);
    await this.addTournaments(events, listed, registrations, seats);

    return [...events.values()].sort((a, b) => byLiveThenNewest(a.event, b.event));
  }

  /**
   * Every Event of each club where the caller is an editor or above (`MANAGE_EVENT_ROLE`, the bar
   * of the referee swap), with its Tournaments: Claude's list of the Events she organises (ruling
   * 1044). A test Event is KEPT, for her to test on: the personal space never lists one, and this
   * read is not its. An editor of the club is an insider of each of its Events, so every Tournament
   * is hers to see. A failed read throws: an empty list would say "you organise nothing".
   */
  async listOrganisedEvents(userId: string): Promise<OrganisedEvent[]> {
    const { data: members, error: membersError } = await this.supabase.service
      .from('organization_members')
      .select('organization_id')
      .eq('user_id', userId)
      .in('role', rolesAtLeast(MANAGE_EVENT_ROLE));
    if (membersError) throw new Error(`Organised events: clubs not read: ${membersError.message}`);
    const orgIds = (Array.isArray(members) ? (members as Row[]) : []).map((m) =>
      String(m['organization_id']),
    );
    if (orgIds.length === 0) return [];

    const { data, error } = await this.supabase.service
      .from('events')
      .select('id, slug, name, start_date, end_date, status, timezone, event_kind, photo_mode')
      .in('organization_id', orgIds);
    if (error) throw new Error(`Organised events: Events not read: ${error.message}`);
    const events = (Array.isArray(data) ? (data as Row[]) : []).map(toEventInfo);
    const tournaments = await this.fetchTournamentsForEvents(events.map((event) => event.id));
    return events.sort(byLiveThenNewest).map((event) => ({
      event,
      tournaments: tournaments
        .filter((t) => t.eventId === event.id)
        .map(({ slug, name, weapon }) => ({ slug, name, weapon })),
    }));
  }

  /**
   * Each listed Event's Tournaments she may see, flagging the ones she is entered in, by a
   * Registration or by a seat on a team (`readMySeats`), and her bout count per Event.
   * An entry in a Tournament not listed is neither flagged nor counted.
   */
  private async addTournaments(
    events: Map<string, MyEvent>,
    tournaments: EventTournament[],
    registrations: Awaited<ReturnType<MeEventsService['fetchRegistrations']>>,
    seats: MySeat[],
  ): Promise<void> {
    const [swissByTournament, matchCounts] = await Promise.all([
      this.fetchSwissProgress(tournaments.map((t) => t.id)),
      this.fetchMatchCounts(
        registrations.map((r) => r.id),
        seats.flatMap((s) => (s.live ? [s.teamId] : [])),
      ),
    ]);
    // One claimed row per Event (0220), so one entry of hers per Tournament at most.
    const regByTournament = new Map(registrations.map((r) => [r.tournamentId, r]));
    const seatByTournament = new Map(seats.map((s) => [s.tournamentId, s]));

    for (const t of tournaments) {
      const entry = events.get(t.eventId);
      if (!entry) continue;
      const reg = regByTournament.get(t.id);
      // A team Tournament has no Registration: her seat is her entry there. One Tournament never
      // holds both, by three refusals of 0281: a Registration in a team Tournament and a team in
      // an individual one (`entrant_kind_holds`), a seat of a team of another Tournament
      // (`team_slots_team_fkey`), and a change of kind once there are entrants
      // (`entrant_kind_is_settled`). Were it to, `sideKey` throws: the list fails rather than
      // pick one of her two entries.
      const seat = seatByTournament.get(t.id);
      const side = sideKey(reg?.id, seat?.teamId);
      if (side !== null) {
        entry.roles.isCompetitor = true;
        entry.counts.matches += (matchCounts.get(side) ?? 0) + (seat?.fought ?? 0);
      }
      entry.tournaments.push({
        id: t.id,
        slug: t.slug,
        name: t.name,
        weapon: t.weapon,
        registered: Boolean(reg ?? seat),
        registrationId: reg?.id ?? null,
        poolName: (reg ?? seat)?.poolName ?? null,
        poolTier: (reg ?? seat)?.poolTier ?? null,
        swissRoundsCompleted: swissByTournament.get(t.id)?.completed ?? null,
        swissRoundCount: swissByTournament.get(t.id)?.total ?? null,
        seed: reg?.seed ?? null,
        bibNumber: reg?.bibNumber ?? null,
        team: seat ? { id: seat.teamId, name: seat.teamName, position: seat.position } : null,
      });
    }
  }

  /**
   * What of these Events the caller may see (ruling 164, the bar of 129): a draft Event only a
   * member of its club or an active staff session of it may, and of an Event she may see, the
   * Tournaments `visibleTournaments` keeps, by Event id. An Event missing from the answer is left
   * out as if she had nothing there; a hidden Event's Tournaments are not even read.
   */
  private async readVisibleEvents(
    infos: Iterable<MyEventInfo | null>,
    reader: PublicReader,
  ): Promise<Map<string, EventTournament[]>> {
    const events = await this.readableOf(infos, reader);
    const tournaments = await this.fetchTournamentsForEvents(events.map((event) => event.id));
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const visible = new Map<string, EventTournament[]>();
    for (const event of events) {
      const own = tournaments.filter((t) => t.eventId === event.id);
      visible.set(event.id, await visibleTournaments(deps, event, own, reader));
    }
    return visible;
  }

  /**
   * Her claimed rows that tie her to an Event of the list. Only a row she may know of does
   * (`knownRosterRows`, the bar of ruling 171a): one entered only in Tournaments hidden from her
   * does not. A duty or a Workshop there still ties her to it.
   */
  private async knownClaims<Person extends { id: string; eventId: string; event: unknown }>(
    claimed: Person[],
    visible: Map<string, EventTournament[]>,
    reader: PublicReader,
  ): Promise<Person[]> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const inList = claimed.filter((p) => p.event && visible.has(p.eventId));
    return knownRosterRows(deps, inList, reader);
  }

  /** The Events among these the caller may see (`readableEvents`); a failed read is a 5xx. */
  private readableOf(
    infos: Iterable<MyEventInfo | null>,
    reader: PublicReader,
  ): Promise<CompetitionEvent[]> {
    const ids = [...infos].flatMap((info) => (info ? [info.id] : []));
    return readableEvents({ supabase: this.supabase, orgs: this.orgs }, ids, reader);
  }

  // ── /me/upcoming ──────────────────────────────────────────────────────────

  async getUpcoming(reader: PublicReader, limit: number): Promise<UpcomingAnswer> {
    const claimedPersons = await this.fetchClaimedPersons(reader.userId);
    // A draft Event hidden from her is left out (ruling 164); `getSchedule` already leaves out her
    // bouts and duties in a draft Tournament, for everyone.
    const events = await this.readableOf(
      claimedPersons.map((p) => p.event),
      reader,
    );
    const readable = new Set(events.map((event) => event.id));
    const targets = claimedPersons.flatMap((p) =>
      p.event && readable.has(p.event.id) ? [{ personId: p.id, event: p.event }] : [],
    );
    const { items, partial } = await readEachEventApart(
      targets,
      async (t) =>
        this.upcomingItems(
          t.event,
          await this.schedule.getSchedule(t.event.id, t.personId, t.personId),
        ),
      this.logger,
    );
    return {
      items: items.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)).slice(0, limit),
      partial,
    };
  }

  /** One Event's timed bouts and duties, as "Next up" items. */
  private upcomingItems(info: MyEventInfo, schedule: PersonSchedule): UpcomingItem[] {
    const items: UpcomingItem[] = [];
    for (const m of schedule.matches) {
      if (!m.scheduledAt) continue;
      items.push({
        kind: 'fight',
        eventId: info.id,
        eventSlug: info.slug,
        eventName: info.name,
        eventTimezone: info.timezone,
        scheduledAt: m.scheduledAt,
        matchId: m.id,
        roundCode: m.roundCode,
        tournamentName: m.tournamentName,
        poolName: m.poolName,
        liceName: m.liceName,
        opponentName: m.opponentName,
        teamName: m.teamName,
        isRed: m.isRed,
        role: null,
      });
    }
    for (const s of schedule.refereeSlots) {
      if (!s.scheduledAt) continue;
      items.push({
        kind: 'referee',
        eventId: info.id,
        eventSlug: info.slug,
        eventName: info.name,
        eventTimezone: info.timezone,
        scheduledAt: s.scheduledAt,
        matchId: s.matchId,
        roundCode: s.roundCode,
        tournamentName: s.tournamentName,
        poolName: s.poolName,
        liceName: null,
        opponentName: null,
        teamName: null,
        isRed: null,
        role: s.role,
      });
    }
    return items;
  }

  // ── Private fetchers ────────────────────────────────────────────────────────

  private async fetchClaimedPersons(
    userId: string,
  ): Promise<Array<{ id: string; eventId: string; event: MyEventInfo | null }>> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select(
        'id, event_id, events(id, slug, name, start_date, end_date, status, timezone, event_kind, photo_mode)',
      )
      .eq('claimed_by_user_id', userId);
    if (error) throw new Error(`My events: claimed roster rows not read: ${error.message}`);
    const rows = Array.isArray(data) ? (data as Row[]) : [];
    return rows.map((r) => ({
      id: String(r['id']),
      eventId: String(r['event_id']),
      event: this.mapEvent(one(r['events'])),
    }));
  }

  private async resolveGlobalPersonId(userId: string): Promise<string | null> {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id')
      .eq('claimed_by_user_id', userId)
      .maybeSingle();
    if (error) throw new Error(`My events: profile not read: ${error.message}`);
    return (data as { id: string } | null)?.id ?? null;
  }

  /** Her duties, each with its Event and the id of its Tournament (null for a piste or Event duty). */
  private async fetchRefereeAssignments(
    globalPersonId: string | null,
  ): Promise<Array<MyEventRefereeOf & { event: MyEventInfo | null; tournamentId: string | null }>> {
    if (!globalPersonId) return [];
    const { data, error } = await this.supabase.service
      .from('referee_assignments')
      .select(
        `
        id, role, event_id, pool_id, match_id,
        global_persons ( given_name, family_name ),
        events ( id, slug, name, start_date, end_date, status, timezone, event_kind, photo_mode ),
        pools ( name, phases ( type, config_json, tournaments ( id, name ) ) ),
        matches (
          bracket_slot_id,
          pools ( name, phases ( type, config_json, tournaments ( id, name ) ) ),
          phases ( type, config_json, tournaments ( id, name ) ),
          lices ( name, venues ( name ) )
        ),
        lices ( name, venues ( name ) )
      `,
      )
      .eq('person_id', globalPersonId);
    if (error) throw new Error(`My events: referee duties not read: ${error.message}`);
    const rows = Array.isArray(data) ? (data as Row[]) : [];

    const assignments = rows.map((r) => {
      const pool = one(r['pools']);
      const match = one(r['matches']);
      const matchPool = match ? one(match['pools']) : null;
      const lice = (match ? one(match['lices']) : null) ?? one(r['lices']);
      const venue = lice ? one(lice['venues']) : null;
      const phase = one(pool?.['phases']) ?? one(matchPool?.['phases']) ?? one(match?.['phases']);
      const phaseType = (phase?.['type'] as string | undefined) ?? null;
      const config = (phase?.['config_json'] as { bracketSize?: number } | null) ?? null;
      const tournament = one(phase?.['tournaments']);
      return {
        id: String(r['id'] ?? ''),
        event: this.mapEvent(one(r['events'])),
        role: (r['role'] as string | null) ?? null,
        refereeName: publicName(one(r['global_persons'])),
        tournamentId: (tournament?.['id'] as string | undefined) ?? null,
        tournamentName: (tournament?.['name'] as string | undefined) ?? null,
        poolName:
          (pool?.['name'] as string | undefined) ??
          (matchPool?.['name'] as string | undefined) ??
          null,
        skillName: null as string | null,
        skillColor: null as string | null,
        liceName: (lice?.['name'] as string | undefined) ?? null,
        venueName: (venue?.['name'] as string | undefined) ?? null,
        phaseType,
        bracketSize: config?.bracketSize ?? null,
        bracketSlotId: (match?.['bracket_slot_id'] as string | null) ?? null,
        // The row's own `match_id`: the `matches` embed selects no `id`, so
        // reading it there gave the Swiss round lookup nothing to find.
        matchId: (r['match_id'] as string | null) ?? null,
        matchKind: null as string | null,
        roundOfCount: null as number | null,
        swissRound: null as number | null,
        startsAt: null as string | null,
        endsAt: null as string | null,
        poolId: (r['pool_id'] as string | null) ?? null,
        // The row's OWN scope, for its times: a Match-scoped duty covers its Match.
        duty: {
          eventId: r['event_id'] as string,
          matchId: (r['match_id'] as string | null) ?? null,
          poolId: (r['pool_id'] as string | null) ?? null,
        },
      };
    });

    // Every duty gets an answer; what could not be worked out is null, and logged.
    const windows = await resolveDutyWindows(
      this.supabase.service,
      this.logger,
      // A duty in a test Event is never shown. One in a draft hidden from her is dropped later
      // (ruling 164), after its window is worked out: this read does not know the reader.
      assignments.filter((a) => a.event !== null).map((a) => ({ id: a.id, ...a.duty })),
    );
    for (const a of assignments) Object.assign(a, windows.get(a.id));

    // Bracket round (match-scoped) — resolved without a matches→bracket_slots embed.
    const slotIds = [
      ...new Set(assignments.map((a) => a.bracketSlotId).filter((x): x is string => !!x)),
    ];
    const roundBySlot = await fetchBracketRounds(this.supabase.service, slotIds);
    // Swiss round (match-scoped) — the number lives on swiss_rounds, so it
    // needs the same kind of follow-up lookup the bracket round does. Swiss
    // duties only: the ids ride in the URL, and a referee's other duties
    // would only lengthen it.
    const swissRoundByMatch = await fetchSwissRounds(this.supabase.service, [
      ...new Set(
        assignments
          .filter((a) => a.phaseType === 'swiss')
          .map((a) => a.matchId)
          .filter((x): x is string => !!x),
      ),
    ]);
    for (const a of assignments) {
      const round = a.bracketSlotId ? (roundBySlot.get(a.bracketSlotId) ?? null) : null;
      const { kind, roundOfCount, swissRound } = computeMatchKind(
        a.phaseType,
        round,
        a.bracketSize,
        a.matchId ? (swissRoundByMatch.get(a.matchId) ?? null) : null,
      );
      a.matchKind = kind;
      a.roundOfCount = roundOfCount;
      a.swissRound = swissRound;
    }

    // Pool-scoped assignments carry no direct lice — borrow a representative
    // scheduled match's lice/venue from within the pool.
    const poolsNeedingLice = [
      ...new Set(assignments.filter((a) => !a.liceName && a.poolId).map((a) => a.poolId as string)),
    ];
    if (poolsNeedingLice.length > 0) {
      const { data: pm } = await this.supabase.service
        .from('matches')
        .select('pool_id, lices ( name, venues ( name ) )')
        .in('pool_id', poolsNeedingLice)
        .not('lice_id', 'is', null);
      const byPool = new Map<string, { liceName: string | null; venueName: string | null }>();
      for (const m of Array.isArray(pm) ? (pm as Row[]) : []) {
        const pid = String(m['pool_id']);
        if (byPool.has(pid)) continue;
        const lice = one(m['lices']);
        const venue = lice ? one(lice['venues']) : null;
        byPool.set(pid, {
          liceName: (lice?.['name'] as string | undefined) ?? null,
          venueName: (venue?.['name'] as string | undefined) ?? null,
        });
      }
      for (const a of assignments) {
        const v = a.poolId ? byPool.get(a.poolId) : undefined;
        if (!a.liceName && v) {
          a.liceName = v.liceName;
          a.venueName = v.venueName;
        }
      }
    }

    // Skill name + colour from the role id (referee_skills).
    const roleIds = [...new Set(assignments.map((a) => a.role).filter((x): x is string => !!x))];
    if (roleIds.length > 0) {
      const { data: skills } = await this.supabase.service
        .from('referee_skills')
        .select('id, name, color')
        .in('id', roleIds);
      const byId = new Map<string, { name: string; color: string }>();
      for (const s of Array.isArray(skills) ? (skills as Row[]) : []) {
        byId.set(String(s['id']), {
          name: String(s['name'] ?? ''),
          color: String(s['color'] ?? ''),
        });
      }
      for (const a of assignments) {
        const skill = a.role ? byId.get(a.role) : undefined;
        if (skill) {
          a.skillName = skill.name;
          a.skillColor = skill.color;
        }
      }
    }

    // Chronological, undated last: a duty list is read as "what do I do next".
    // The starts are all ISO strings in UTC, so they compare as text.
    const byStart = (a: { startsAt: string | null }, b: { startsAt: string | null }): number => {
      if (a.startsAt === b.startsAt) return 0;
      if (a.startsAt === null) return 1;
      if (b.startsAt === null) return -1;
      return a.startsAt < b.startsAt ? -1 : 1;
    };

    return [...assignments].sort(byStart).map((a) => ({
      id: a.id,
      event: a.event,
      role: a.role,
      refereeName: a.refereeName,
      tournamentId: a.tournamentId,
      tournamentName: a.tournamentName,
      poolName: a.poolName,
      skillName: a.skillName,
      skillColor: a.skillColor,
      liceName: a.liceName,
      venueName: a.venueName,
      matchKind: a.matchKind,
      roundOfCount: a.roundOfCount,
      swissRound: a.swissRound,
      bracketSlotId: a.bracketSlotId,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
    }));
  }

  private async fetchWorkshopEventIds(
    personIds: string[],
  ): Promise<Map<string, MyEventInfo | null>> {
    if (personIds.length === 0) return new Map();
    const { data, error } = await this.supabase.service
      .from('workshop_enrollments')
      .select(
        'workshop_sessions ( workshops ( event_id, events ( id, slug, name, start_date, end_date, status, timezone, event_kind, photo_mode ) ) )',
      )
      .in('user_id', personIds)
      .in('status', ['confirmed', 'intent', 'waitlisted']);
    if (error) throw new Error(`My events: workshop enrolments not read: ${error.message}`);
    const rows = Array.isArray(data) ? (data as Row[]) : [];
    const map = new Map<string, MyEventInfo | null>();
    for (const r of rows) {
      const session = one(r['workshop_sessions']);
      const workshop = session ? one(session['workshops']) : null;
      const event = workshop ? this.mapEvent(one(workshop['events'])) : null;
      if (event) map.set(event.id, event);
    }
    return map;
  }

  /**
   * Events where the user is an instructor — union of the event-scoped roster
   * (event_instructors) and workshop leads (workshop_instructors → workshops →
   * events), both keyed on global_persons.id. Mirrors the two instructor
   * sources surfaced by the /me instructor dashboard and the public roster.
   * Test events are dropped via mapEvent.
   *
   * Returns the event map (surfaces instructor-only events in /me) plus the
   * taught workshops per event (workshop leads only — roster-only instructors
   * teach no specific workshop, so they contribute an event but no rows), so the
   * /me overview can render a "Workshops · Instructor" card.
   */
  private async fetchInstructorEventIds(globalPersonId: string | null): Promise<{
    events: Map<string, MyEventInfo | null>;
    workshopsByEvent: Map<string, MyEventWorkshopTeaching[]>;
  }> {
    const events = new Map<string, MyEventInfo | null>();
    const workshopsByEvent = new Map<string, MyEventWorkshopTeaching[]>();
    if (!globalPersonId) return { events, workshopsByEvent };

    const [rosterRes, workshopRes] = await Promise.all([
      this.supabase.service
        .from('event_instructors')
        .select(
          'events ( id, slug, name, start_date, end_date, status, timezone, event_kind, photo_mode )',
        )
        .eq('person_id', globalPersonId),
      this.supabase.service
        .from('workshop_instructors')
        .select(
          `workshops (
            id, slug, title, event_id,
            events ( id, slug, name, start_date, end_date, status, timezone, event_kind, photo_mode ),
            workshop_sessions ( id, starts_at, ends_at, location_label, status )
          )`,
        )
        .eq('global_person_id', globalPersonId),
    ]);
    const failed = rosterRes.error ?? workshopRes.error;
    if (failed) throw new Error(`My events: teaching not read: ${failed.message}`);

    const rosterRows = Array.isArray(rosterRes.data) ? (rosterRes.data as Row[]) : [];
    for (const r of rosterRows) {
      const event = this.mapEvent(one(r['events']));
      if (event) events.set(event.id, event);
    }

    const workshopRows = Array.isArray(workshopRes.data) ? (workshopRes.data as Row[]) : [];
    for (const r of workshopRows) {
      const workshop = one<Row>(r['workshops']);
      const event = workshop ? this.mapEvent(one(workshop['events'])) : null;
      if (!workshop || !event) continue;
      events.set(event.id, event);
      // Surface the event even when the workshop row is thin; only add a card
      // when we actually have a workshop to point at.
      const workshopId = workshop['id'];
      if (!workshopId) continue;
      const rows = workshopsByEvent.get(event.id) ?? [];
      // One row per session taught; a Workshop with no session yet still shows, with no time.
      const sessions = workshopSessions(workshop);
      for (const session of sessions.length > 0 ? sessions : [null]) {
        rows.push({
          workshopId: String(workshopId),
          sessionId: session ? String(session['id']) : null,
          workshopSlug: (workshop['slug'] as string | null) ?? null,
          workshopName: String(workshop['title'] ?? ''),
          sessionStart: (session?.['starts_at'] as string | null) ?? null,
          sessionEnd: (session?.['ends_at'] as string | null) ?? null,
          location: (session?.['location_label'] as string | null) ?? null,
          sessionCancelled: session?.['status'] === 'cancelled',
        });
      }
      workshopsByEvent.set(event.id, rows);
    }

    return { events, workshopsByEvent };
  }

  /**
   * Swiss round progress per tournament: rounds completed out of the configured
   * total. Two batched queries for the whole list, not one per tournament.
   */
  private async fetchSwissProgress(
    tournamentIds: string[],
  ): Promise<Map<string, { completed: number; total: number }>> {
    const out = new Map<string, { completed: number; total: number }>();
    if (tournamentIds.length === 0) return out;

    const { data: phases } = await this.supabase.service
      .from('phases')
      .select('id, tournament_id, config_json')
      .eq('type', 'swiss')
      .in('tournament_id', tournamentIds);
    const phaseRows = Array.isArray(phases) ? (phases as Row[]) : [];
    if (phaseRows.length === 0) return out;

    const tournamentByPhase = new Map<string, string>();
    for (const phase of phaseRows) {
      const phaseId = String(phase['id']);
      tournamentByPhase.set(phaseId, String(phase['tournament_id']));
      out.set(String(phase['tournament_id']), {
        completed: 0,
        total: parseSwissConfig(phase['config_json'])?.roundCount ?? 0,
      });
    }

    const { data: rounds } = await this.supabase.service
      .from('swiss_rounds')
      .select('phase_id, status')
      .in('phase_id', [...tournamentByPhase.keys()]);
    for (const round of Array.isArray(rounds) ? (rounds as Row[]) : []) {
      if (round['status'] !== 'completed') continue;
      const tournamentId = tournamentByPhase.get(String(round['phase_id']));
      const entry = tournamentId ? out.get(tournamentId) : undefined;
      if (entry) entry.completed += 1;
    }
    return out;
  }

  private async fetchRegistrations(personIds: string[]): Promise<
    Array<{
      id: string;
      tournamentId: string;
      seed: number | null;
      bibNumber: number | null;
      poolName: string | null;
      poolTier: PoolTier | null;
    }>
  > {
    if (personIds.length === 0) return [];
    const { data, error } = await this.supabase.service
      .from('registrations')
      .select('id, tournament_id, seed, bib_number, status')
      .in('person_id', personIds)
      .neq('status', 'withdrawn');
    if (error) throw new Error(`My events: entries not read: ${error.message}`);
    const rows = Array.isArray(data) ? (data as Row[]) : [];
    const regs = rows.map((r) => ({
      id: String(r['id']),
      tournamentId: String(r['tournament_id']),
      seed: (r['seed'] as number | null) ?? null,
      bibNumber: (r['bib_number'] as number | null) ?? null,
      poolName: null as string | null,
      poolTier: null as PoolTier | null,
    }));

    // Resolve each registration's pool (if any) via pool_members → pools: the Pool of the last
    // pool round she sits in (S2 part 2).
    const regIds = regs.map((r) => r.id);
    if (regIds.length > 0) {
      const { data: members, error: membersError } = await this.supabase.service
        .from('pool_members')
        .select(LAST_ROUND_POOL_SELECT)
        .in('registration_id', regIds);
      if (membersError) throw new Error(`My events: Pools not read: ${membersError.message}`);
      const poolByReg = lastRoundSeats(Array.isArray(members) ? (members as Row[]) : []);
      for (const r of regs) {
        r.poolName = poolByReg.get(r.id)?.name ?? null;
        r.poolTier = poolByReg.get(r.id)?.tier ?? null;
      }
    }
    return regs;
  }

  private async fetchTournamentsForEvents(eventIds: string[]): Promise<EventTournament[]> {
    if (eventIds.length === 0) return [];
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, event_id, slug, name, weapon, status')
      .in('event_id', eventIds)
      .order('name', { ascending: true });
    // A 5xx: read as "no Tournament", her entries would vanish without a word.
    if (error) throw new Error(`tournaments read failed: ${error.message}`);
    const rows = Array.isArray(data) ? (data as Row[]) : [];
    return rows.map((t) => ({
      id: String(t['id']),
      eventId: String(t['event_id']),
      slug: String(t['slug']),
      name: String(t['name']),
      weapon: (t['weapon'] as string | null) ?? null,
      status: String(t['status'] ?? ''),
    }));
  }

  /**
   * Her bouts, counted by her side: by each of her Registrations, and by each of her live teams,
   * whose every Match she fights, Slot holder or Reserve (ruling 1106). Keyed by side key
   * (`sidesOf`). A finished team bout is not counted here: `readMySeats` counts those she fought.
   */
  private async fetchMatchCounts(
    registrationIds: string[],
    liveTeamIds: string[],
  ): Promise<Map<string, number>> {
    const sides = [
      ...registrationIds.map((id) => ({ id, team: false })),
      ...liveTeamIds.map((id) => ({ id, team: true })),
    ];
    const idsOf = (piece: typeof sides, team: boolean) =>
      piece.filter((side) => side.team === team).map((side) => side.id);
    // Past 1000 bouts PostgREST cuts a read and says nothing (1138): page by id, piece by piece.
    // A bout whose two sides sit in two pieces is read twice: it counts once, by its id. No side,
    // no piece, no read.
    let read: Row[];
    try {
      read = await readEveryRowInChunks<(typeof sides)[number], Row>(sides, (piece, after) => {
        const query = this.supabase.service
          .from('matches')
          .select(
            'id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id',
          )
          // A piece is never empty (`inListChunks`), so its filter names a side.
          .or(ownBoutsFilter(idsOf(piece, false), idsOf(piece, true)) as string)
          .order('id', { ascending: true });
        return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      });
    } catch (err) {
      if (err instanceof PageReadFailed) {
        throw new Error(`My events: bout counts not read: ${err.message}`, { cause: err });
      }
      throw err;
    }
    const counts = new Map<string, number>();
    for (const bout of new Map(read.map((m) => [String(m['id']), m])).values()) {
      const own = ownSidesOf(bout, { registrationIds, liveTeamIds, foughtTeams: new Map() });
      const { red, blue } = sidesOf(bout);
      for (const side of [red, blue]) {
        if (side !== null && own.has(side)) counts.set(side, (counts.get(side) ?? 0) + 1);
      }
    }
    return counts;
  }

  private mapEvent(row: Row | null): MyEventInfo | null {
    if (!row) return null;
    // Test events are hidden from the personal space. mapEvent is the single
    // choke point for every /me source (competitor, referee, workshop), so
    // dropping them here keeps listMyEvents + getUpcoming test-free.
    // Club events are NOT dropped: they are public and the user took part in
    // them, they simply never count toward statistics. The kind rides along so
    // the UI can tag them.
    if (!isPubliclyVisible(asEventKind(row['event_kind']))) return null;
    return toEventInfo(row);
  }

  // ── /me/workshop-history ────────────────────────────────────────────────────

  /**
   * Every workshop the signed-in user has attended, grouped by event, for the
   * personal Workshop profile (/me/profile?tab=workshop). "Attended" = an
   * enrollment in status `confirmed` or `intent` (waitlisted/cancelled excluded).
   *
   * Identity: `workshop_enrollments.user_id` holds the event-scoped `persons.id`,
   * so we resolve the user's claimed persons first (like listMyEvents) and query
   * enrollments by those ids. Test events are dropped via mapEvent. Events are
   * ordered most-recent first; workshops within an event by session start.
   */
  async getMyWorkshopHistory(userId: string): Promise<WorkshopHistoryGroup[]> {
    const claimedPersons = await this.fetchClaimedPersons(userId);
    const personIds = claimedPersons.map((p) => p.id);
    if (personIds.length === 0) return [];

    const { data } = await this.supabase.service
      .from('workshop_enrollments')
      .select(
        `workshop_sessions (
          id, starts_at, ends_at, location_label, status,
          venues ( name ), venue_areas ( name ),
          workshops (
            id, slug, title, short_description, description_md,
            category, level, weapon, language, color, cover_image_url,
            capacity, waitlist_enabled, duration_minutes,
            events ( id, slug, name, start_date, end_date, status, timezone, event_kind ),
            workshop_instructors ( global_person_id, display_name )
          )
        )`,
      )
      .in('user_id', personIds)
      .in('status', ['confirmed', 'intent']);

    const rows = Array.isArray(data) ? (data as Row[]) : [];

    // event id → group, deduping repeated workshops (a user with >1 claimed
    // person in the same event could otherwise surface the same workshop twice).
    const groups = new Map<
      string,
      { event: MyEventInfo; workshops: Map<string, WorkshopHistoryWorkshop> }
    >();
    for (const r of rows) {
      const session = one<Row>(r['workshop_sessions']);
      // A seat in a cancelled session was not attended (ruling 529). Dropped per booking, before
      // the per-Workshop dedup: a cancelled Saturday read first must not hide a Sunday attended.
      if (!session || session['status'] === 'cancelled') continue;
      const workshop = one<Row>(session['workshops']);
      if (!workshop) continue;
      const event = this.mapEvent(one(workshop['events']));
      if (!event) continue; // drops test + missing events

      let group = groups.get(event.id);
      if (!group) {
        group = { event, workshops: new Map() };
        groups.set(event.id, group);
      }
      const workshopId = String(workshop['id']);
      if (group.workshops.has(workshopId)) continue;
      group.workshops.set(workshopId, this.mapHistoryWorkshop(workshop, session));
    }

    const firstStart = (w: WorkshopHistoryWorkshop): string | null =>
      w.sessions
        .map((s) => s.startsAt)
        .filter((v): v is string => Boolean(v))
        .sort()[0] ?? null;

    return (
      [...groups.values()]
        .map((g) => ({
          event: {
            id: g.event.id,
            slug: g.event.slug,
            name: g.event.name,
            timezone: g.event.timezone,
            startDate: g.event.startDate,
          },
          workshops: [...g.workshops.values()].sort((a, b) => {
            const sa = firstStart(a);
            const sb = firstStart(b);
            if (sa && sb) return sa < sb ? -1 : sa > sb ? 1 : 0;
            if (sa) return -1;
            if (sb) return 1;
            return a.title.localeCompare(b.title);
          }),
        }))
        // Most recent event first; events without a start date sort last.
        .sort((a, b) => (b.event.startDate ?? '').localeCompare(a.event.startDate ?? ''))
    );
  }

  private mapHistoryWorkshop(w: Row, s: Row): WorkshopHistoryWorkshop {
    const venue = one<Row>(s['venues']);
    const area = one<Row>(s['venue_areas']);
    const capacity = (w['capacity'] as number | null) ?? null;
    const instructors = Array.isArray(w['workshop_instructors'])
      ? (w['workshop_instructors'] as Row[])
      : [];
    return {
      id: String(w['id']),
      slug: String(w['slug']),
      title: String(w['title'] ?? ''),
      shortDescription: (w['short_description'] as string | null) ?? null,
      descriptionMd: (w['description_md'] as string | null) ?? null,
      category: (w['category'] as string | null) ?? null,
      level: (w['level'] as string | null) ?? null,
      weapon: (w['weapon'] as string | null) ?? null,
      language: (w['language'] as string | null) ?? null,
      color: (w['color'] as string | null) ?? null,
      coverImageUrl: (w['cover_image_url'] as string | null) ?? null,
      capacity,
      waitlistEnabled: w['waitlist_enabled'] === true,
      durationMinutes: (w['duration_minutes'] as number | null) ?? null,
      sessions: [
        {
          id: String(s['id']),
          startsAt: (s['starts_at'] as string | null) ?? null,
          endsAt: (s['ends_at'] as string | null) ?? null,
          locationLabel: (s['location_label'] as string | null) ?? null,
          venue: venue ? { name: String(venue['name']) } : null,
          area: area ? { name: String(area['name']) } : null,
          capacity,
          confirmedCount: 0,
          status: (s['status'] as string | null) ?? null,
        },
      ],
      instructors: instructors.map((i) => ({
        globalPersonId: (i['global_person_id'] as string | null) ?? null,
        displayName: String(i['display_name'] ?? ''),
      })),
    };
  }

  // ── /me/instructor-workshops ────────────────────────────────────────────────

  /**
   * Every workshop the signed-in user TEACHES (inverse of getMyWorkshopHistory),
   * grouped by event, with live confirmed/waitlist counts per session. Powers the
   * personal-space Instructor page.
   *
   * Identity: instructors are keyed by `workshop_instructors.global_person_id`
   * (= global_persons.id), resolved from the auth user via claimed_by_user_id.
   * Test events are dropped via mapEvent. Events most-recent first; workshops
   * within an event by first session start.
   */
  async getInstructorWorkshops(userId: string): Promise<InstructorWorkshopGroup[]> {
    const globalPersonId = await this.resolveGlobalPersonId(userId);
    if (!globalPersonId) return [];

    const { data } = await this.supabase.service
      .from('workshop_instructors')
      .select(
        `workshops (
          id, slug, title, short_description, prerequisites, description_md,
          category, level, weapon, language, color, cover_image_url,
          capacity, waitlist_enabled, duration_minutes,
          events ( id, slug, name, start_date, end_date, status, timezone, event_kind ),
          workshop_sessions (
            id, starts_at, ends_at, status, location_label,
            venues ( name ), venue_areas ( name )
          )
        )`,
      )
      .eq('global_person_id', globalPersonId);

    const rows = Array.isArray(data) ? (data as Row[]) : [];

    const groups = new Map<
      string,
      { event: MyEventInfo; workshops: Map<string, InstructorWorkshop> }
    >();
    const sessionIds: string[] = [];

    for (const r of rows) {
      const workshop = one<Row>(r['workshops']);
      if (!workshop) continue;
      const event = this.mapEvent(one(workshop['events']));
      if (!event) continue; // drops test + missing events

      let group = groups.get(event.id);
      if (!group) {
        group = { event, workshops: new Map() };
        groups.set(event.id, group);
      }
      const workshopId = String(workshop['id']);
      if (group.workshops.has(workshopId)) continue;

      const capacity = (workshop['capacity'] as number | null) ?? null;
      const mappedSessions: InstructorWorkshopSession[] = workshopSessions(workshop).map((s) => {
        const id = String(s['id']);
        sessionIds.push(id);
        const venue = one<Row>(s['venues']);
        const area = one<Row>(s['venue_areas']);
        return {
          id,
          startsAt: (s['starts_at'] as string | null) ?? null,
          endsAt: (s['ends_at'] as string | null) ?? null,
          status: (s['status'] as string | null) ?? null,
          locationLabel: (s['location_label'] as string | null) ?? null,
          venue: venue ? { name: String(venue['name']) } : null,
          area: area ? { name: String(area['name']) } : null,
          capacity,
          confirmedCount: 0,
          waitlistCount: 0,
        };
      });

      group.workshops.set(workshopId, {
        id: workshopId,
        slug: String(workshop['slug']),
        title: String(workshop['title'] ?? ''),
        shortDescription: (workshop['short_description'] as string | null) ?? null,
        prerequisites: (workshop['prerequisites'] as string | null) ?? null,
        descriptionMd: (workshop['description_md'] as string | null) ?? null,
        category: (workshop['category'] as string | null) ?? null,
        level: (workshop['level'] as string | null) ?? null,
        weapon: (workshop['weapon'] as string | null) ?? null,
        language: (workshop['language'] as string | null) ?? null,
        color: (workshop['color'] as string | null) ?? null,
        coverImageUrl: (workshop['cover_image_url'] as string | null) ?? null,
        capacity,
        waitlistEnabled: workshop['waitlist_enabled'] === true,
        durationMinutes: (workshop['duration_minutes'] as number | null) ?? null,
        sessions: mappedSessions,
        instructors: [],
      });
    }

    // Live counts for every session in one query.
    if (sessionIds.length > 0) {
      const { data: enr } = await this.supabase.service
        .from('workshop_enrollments')
        .select('workshop_session_id, status')
        .in('workshop_session_id', sessionIds);
      const counts = new Map<string, { confirmed: number; waitlisted: number }>();
      for (const e of Array.isArray(enr) ? (enr as Row[]) : []) {
        const sid = String(e['workshop_session_id']);
        const c = counts.get(sid) ?? { confirmed: 0, waitlisted: 0 };
        const st = String(e['status']);
        if (st === 'confirmed') c.confirmed++;
        else if (st === 'waitlisted') c.waitlisted++;
        counts.set(sid, c);
      }
      for (const g of groups.values()) {
        for (const w of g.workshops.values()) {
          for (const s of w.sessions) {
            const c = counts.get(s.id);
            if (c) {
              s.confirmedCount = c.confirmed;
              s.waitlistCount = c.waitlisted;
            }
          }
        }
      }
    }

    // Co-instructors for every workshop in one query (the viewer is one of them,
    // but co-teachers are surfaced on the card). Separate query — not a nested
    // workshops → workshop_instructors self-embed — to avoid PostgREST ambiguity.
    const workshopIds = [...new Set([...groups.values()].flatMap((g) => [...g.workshops.keys()]))];
    if (workshopIds.length > 0) {
      const { data: instr } = await this.supabase.service
        .from('workshop_instructors')
        .select('workshop_id, global_person_id, display_name')
        .in('workshop_id', workshopIds);
      const byWorkshop = new Map<string, InstructorWorkshop['instructors']>();
      for (const i of Array.isArray(instr) ? (instr as Row[]) : []) {
        const wid = String(i['workshop_id']);
        const arr = byWorkshop.get(wid) ?? [];
        arr.push({
          globalPersonId: (i['global_person_id'] as string | null) ?? null,
          displayName: String(i['display_name'] ?? ''),
        });
        byWorkshop.set(wid, arr);
      }
      for (const g of groups.values())
        for (const w of g.workshops.values()) w.instructors = byWorkshop.get(w.id) ?? [];
    }

    const firstStart = (w: InstructorWorkshop): string | null =>
      w.sessions
        .map((s) => s.startsAt)
        .filter((v): v is string => Boolean(v))
        .sort()[0] ?? null;

    return [...groups.values()]
      .map((g) => ({
        event: {
          id: g.event.id,
          slug: g.event.slug,
          name: g.event.name,
          timezone: g.event.timezone,
          startDate: g.event.startDate,
        },
        workshops: [...g.workshops.values()].sort((a, b) => {
          const sa = firstStart(a);
          const sb = firstStart(b);
          if (sa && sb) return sa < sb ? -1 : sa > sb ? 1 : 0;
          if (sa) return -1;
          if (sb) return 1;
          return a.title.localeCompare(b.title);
        }),
        myGlobalPersonId: globalPersonId,
      }))
      .sort((a, b) => (b.event.startDate ?? '').localeCompare(a.event.startDate ?? ''));
  }
}
