import { UnauthorizedException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { unreadable } from '../../common/log-reason';
import type { OrganizationsService } from '../organizations/organizations.service';
import type { ScoringActor } from '../staff/staff.service';
import { matchLocked } from './match-locked';
import { sideKindsOf, type BoutSideKinds } from './named-side';
import { entryIdTaken, matchNotFound } from './pad-refusals';

/**
 * What the doors of an entry that is neither a hit nor a card ask (a protest, a score correction):
 * the Match it is recorded on, who may record it, and whether the pad's id is saved already.
 */
type Row = Record<string, unknown>;

/** The Match an entry is recorded on, and its club, in one read. */
const BOUT_SELECT =
  'id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id, ' +
  'locked_at, current_round, awaiting_round_advance, ' +
  'phases!inner(tournament_id, tournaments!inner(events!inner(organization_id)))';

/** Its sides (`BoutSideKinds`): a Registration's or a team's key, null while not known. */
export interface EntryBout extends BoutSideKinds {
  id: string;
  status: string | null;
  lockedAt: string | null;
  currentRound: number;
  /** A round is closed and the next one is not open. */
  awaitingRoundAdvance: boolean;
  tournamentId: string;
  organizationId: string;
}

type BoutEmbed = Row & {
  phases: { tournament_id: string; tournaments: { events: { organization_id: string } } };
};

export async function entryBoutOf(db: SupabaseClient, matchId: string): Promise<EntryBout> {
  const { data, error } = await db
    .from('matches')
    .select(BOUT_SELECT)
    .eq('id', matchId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of matches', error);
  if (!data) throw matchNotFound();
  const row = data as unknown as BoutEmbed;
  return {
    id: row['id'] as string,
    status: (row['status'] as string | null) ?? null,
    lockedAt: (row['locked_at'] as string | null) ?? null,
    ...sideKindsOf(row),
    currentRound: (row['current_round'] as number | null) ?? 1,
    awaitingRoundAdvance: row['awaiting_round_advance'] === true,
    tournamentId: row.phases.tournament_id,
    organizationId: row.phases.tournaments.events.organization_id,
  };
}

/**
 * A signed-in caller needs the club's scorekeeper role. A pad's staff session was checked on its
 * piste by the route, and a super admin correcting an over Event needs no club role.
 */
export async function assertEntryScorer(
  orgs: Pick<OrganizationsService, 'assertOrgRole'>,
  bout: EntryBout,
  actor?: ScoringActor,
): Promise<void> {
  if (actor?.staffAccountId || actor?.correctsOverEvent) return;
  if (!actor?.userId) throw new UnauthorizedException('Authentication required');
  await orgs.assertOrgRole(bout.organizationId, actor.userId, 'scorekeeper');
}

export function assertEntryNotLocked(bout: EntryBout, actor?: ScoringActor): void {
  if (bout.lockedAt && !actor?.canOverrideLocked) throw matchLocked();
}

/**
 * The saved entry this pad id names, or null. A `client_uuid` is unique across every bout, so a row
 * of another bout is no replay of this one: refused, as a card's is. A failed read is an error,
 * never "not saved".
 */
export async function savedEntryOf(
  db: SupabaseClient,
  entry: { table: 'match_protests' | 'match_score_corrections'; noun: 'protest' | 'correction' },
  matchId: string,
  clientUuid: string,
): Promise<Row | null> {
  const { data, error } = await db
    .from(entry.table)
    .select('*')
    .eq('client_uuid', clientUuid)
    .maybeSingle();
  if (error) throw unreadable(`the read of ${entry.table}`, error);
  const stored = data as Row | null;
  if (stored && stored['match_id'] !== matchId) throw entryIdTaken(entry.noun);
  return stored;
}
