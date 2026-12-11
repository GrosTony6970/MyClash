/**
 * What the Pools page needs to know about a seat's kind: an individual Tournament seats
 * Registrations, a team Tournament seats teams (ADR-022). Pure, so the page stays a shell.
 */

import type { ApiFailure, ApiResult } from '@myclash/api-client';
import type { PoolSeat } from '@myclash/types/pool-standings';
import { refusalKey, type RefusalKeys } from '@/lib/named-refusal';

/** A Tournament's kind of entrant (`tournaments.entrant_kind`). */
export type SeatKind = 'individual' | 'team';

/** A seat in a Pool, with its seed there. */
export interface PoolMemberSeat extends PoolSeat {
  seed: number;
}

/** How a team Tournament spreads its teams over the Pools (rulings 971, 1109). */
export type TeamSpread = 'seed' | 'rating' | 'random';

/** The title of a seat's rating badge: a team's is an average (ruling 1134), a Fighter's is not. */
export function ratingTitleKey(kind: PoolSeat['kind']): string {
  return kind === 'team'
    ? 'organizer.pools.page.hemaRatingTitleTeam'
    : 'organizer.pools.page.hemaRatingTitle';
}

/** The Tournament's kind as the Tournaments list sends it. An unread list reads individual. */
export function seatKindOf(tournament: { entrant_kind?: string | null } | null): SeatKind {
  return tournament?.entrant_kind === 'team' ? 'team' : 'individual';
}

/**
 * The body that seats one entrant in a Pool: a team by `teamId`, a Fighter by `registrationId`
 * (`AddPoolMemberDto`, exactly one).
 */
export function seatBody(seat: PoolSeat): { teamId: string } | { registrationId: string } {
  return seat.kind === 'team' ? { teamId: seat.sideId } : { registrationId: seat.sideId };
}

/** A seat's refusals the page names, by the API's `code`: an out team takes no Pool seat (slice 8). */
const SEAT_REFUSALS: RefusalKeys = { code: { team_is_out: 'organizer.teams.refusal.teamIsOut' } };

/** The sentence for a refused seat, in the reader's language; null for any other answer. */
export function seatRefusal(r: ApiFailure, t: (key: string) => string): string | null {
  const key = refusalKey(r, SEAT_REFUSALS);
  return key ? t(key) : null;
}

/**
 * A seat edit whose answer is the server's fault, or never came: it may have landed in part, or
 * whole. The API has no transaction there, and a second call ends what the first one left.
 */
export function mayBeHalfDone(r: ApiResult<unknown>): boolean {
  return !r.ok && (r.kind === 'network' || (r.kind === 'http' && r.status >= 500));
}

export interface GenerateSettings {
  mode: 'poolCount' | 'targetSize';
  poolCount: number;
  targetSize: number;
  schoolSeparation: boolean;
  skillBalance: boolean;
  teamSpread: TeamSpread;
  /** Fought bouts the operator agreed to discard; 0 for none. */
  discard: number;
}

/**
 * The generate-pools body for the kind. A team has no club, so a team body carries the spread
 * (its rating is the spread's own) and not the club and skill switches, which the API refuses on
 * a team Tournament
 * (`teamDrawOf`). A hidden field is not sent.
 */
export function generateBody(kind: SeatKind, s: GenerateSettings): Record<string, unknown> {
  const body: Record<string, unknown> =
    kind === 'team'
      ? { teamSpread: s.teamSpread }
      : { enforceSchoolSeparation: s.schoolSeparation, enforceSkillBalance: s.skillBalance };
  if (s.mode === 'poolCount') body['poolCount'] = s.poolCount;
  else body['targetSize'] = s.targetSize;
  if (s.discard > 0) body['discardScoredResults'] = s.discard;
  return body;
}

/** The i18n keys of the page's words that name the entrants. */
export interface SeatWords {
  countOne: string;
  countMany: string;
  dropHere: string;
  perPool: string;
  previewOne: string;
  previewMany: string;
  previewEmptyOne: string;
  previewEmptyMany: string;
  unassignedEmpty: string;
  seatEditFailed: string;
}

const WORDS: Record<SeatKind, SeatWords> = {
  individual: {
    countOne: 'organizer.pools.page.fightersCountSingular',
    countMany: 'organizer.pools.page.fightersCountPlural',
    dropHere: 'organizer.pools.page.dropFightersHere',
    perPool: 'organizer.pools.page.fightersPerPool',
    previewOne: 'organizer.pools.page.previewPoolsSingular',
    previewMany: 'organizer.pools.page.previewPoolsPlural',
    previewEmptyOne: 'organizer.pools.page.previewEmptySingular',
    previewEmptyMany: 'organizer.pools.page.previewEmptyPlural',
    unassignedEmpty: 'organizer.pools.page.unassignedEmpty',
    seatEditFailed: 'organizer.pools.page.seatEditFailed',
  },
  team: {
    countOne: 'organizer.pools.page.teamsCountSingular',
    countMany: 'organizer.pools.page.teamsCountPlural',
    dropHere: 'organizer.pools.page.dropTeamsHere',
    perPool: 'organizer.pools.page.teamsPerPool',
    previewOne: 'organizer.pools.page.previewTeamPoolsSingular',
    previewMany: 'organizer.pools.page.previewTeamPoolsPlural',
    previewEmptyOne: 'organizer.pools.page.previewEmptyTeamsSingular',
    previewEmptyMany: 'organizer.pools.page.previewEmptyTeamsPlural',
    unassignedEmpty: 'organizer.pools.page.unassignedTeamsEmpty',
    seatEditFailed: 'organizer.pools.page.seatEditFailedTeam',
  },
};

export function seatWords(kind: SeatKind): SeatWords {
  return WORDS[kind];
}
