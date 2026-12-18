import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolRound, PoolTier } from '@myclash/types/tournament-format';
import { isPublicTournamentEmbed } from '../../../common/auth/competition-visibility';
import { databaseFailed } from '../../../common/database-failed';
import type {
  NotificationSchedulerService,
  ScheduledNotificationJob,
} from '../../../workers/notification-scheduler.worker';
import { sideKey } from '@myclash/types/side-key';
import { storedKind } from '../../events/tournament-kind';
import { outSinceByEntrantOf } from '../../phases/out-entrants';
import { teamAudienceOf, type Audience, type Recipient } from './pool-round-team-contacts';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';
import { goOnTo, poolRound, roundOver } from '../notice-texts/pool-round-texts';
import { sessionWhen } from '../notice-texts/session-when';

const logger = new Logger('PoolRoundNotice');

/**
 * Where a Fighter sits in a drawn round: her Pool and its level (S2 part 3; null in a round with
 * no levels), and the piste and start of her first bout.
 */
export interface SeatWords {
  pool: string;
  tier: PoolTier | null;
  piste: string | null;
  at: string | null;
}

export interface PoolRoundNoticeDeps {
  db: SupabaseClient;
  scheduler: Pick<NotificationSchedulerService, 'sendImmediateBulk'>;
  rankingAfter: (tournamentId: string, round: PoolRound) => Promise<RankingAfter>;
}

interface RoundRow {
  round: number | null;
  tournaments: {
    id: string;
    name: string;
    slug?: string | null;
    status?: string | null;
    entrant_kind?: string | null;
    events?: {
      slug?: string | null;
      status?: string | null;
      event_kind?: string | null;
      timezone?: string | null;
    } | null;
  } | null;
}

interface PoolRow {
  name: string;
  tier: PoolTier | null;
  pool_members: Array<{ registration_id: string | null; team_id: string | null }> | null;
  matches: Array<{
    red_registration_id: string | null;
    blue_registration_id: string | null;
    red_team_id: string | null;
    blue_team_id: string | null;
    scheduled_at: string | null;
    lices: { name?: string | null } | null;
  }> | null;
}

/**
 * Who sits where in a round, by side key (a Registration, or a team: ruling 1434): read before a
 * new draw, and after each.
 */
export async function seatWordsOf(
  db: SupabaseClient,
  phaseId: string,
): Promise<Map<string, SeatWords>> {
  const { data, error } = await db
    .from('pools')
    .select(
      'name, tier, pool_members(registration_id, team_id), matches(red_registration_id, blue_registration_id, red_team_id, blue_team_id, scheduled_at, lices(name))',
    )
    .eq('phase_id', phaseId);
  if (error) throw databaseFailed('the read of pools', error);
  const seats = new Map<string, SeatWords>();
  for (const pool of (data ?? []) as unknown as PoolRow[]) {
    for (const seat of pool.pool_members ?? []) {
      const id = sideKey(seat.registration_id, seat.team_id);
      if (!id) continue;
      const first = (pool.matches ?? [])
        .filter(
          (bout) =>
            sideKey(bout.red_registration_id, bout.red_team_id) === id ||
            sideKey(bout.blue_registration_id, bout.blue_team_id) === id,
        )
        .sort((a, b) => (a.scheduled_at ?? '￿').localeCompare(b.scheduled_at ?? '￿'))[0];
      seats.set(id, {
        pool: pool.name,
        tier: pool.tier ?? null,
        piste: first?.lices?.name ?? null,
        at: first?.scheduled_at ?? null,
      });
    }
  }
  return seats;
}

const sameSeat = (a: SeatWords | undefined, b: SeatWords): boolean =>
  a !== undefined && a.pool === b.pool && a.tier === b.tier && a.piste === b.piste && a.at === b.at;

/**
 * The message at the draw of pool round 2 or 3 (S2 part 2, Task 14; spec "The message at the
 * draw", calls 5 and 9): to each Fighter who goes on, her Pool, piste and time; to each who fought
 * the round before and is still in but did not go on, her place. A Fighter who is out is told
 * nothing. `before` is who sat where before a new draw, or a reserve's seat: then only those whose
 * Pool, piste or time changed, and those who went in or out, are told, again (`replace`: the job
 * of the first message is kept a day and would swallow it). Nothing for a Tournament the public
 * cannot open (ruling 198, as the Swiss round). The preference is the Swiss round's.
 *
 * Its callers do not wait for it and log what it throws: the round is drawn either way, and nobody
 * is told twice for a send that failed.
 */
export async function tellRoundDrawn(
  deps: PoolRoundNoticeDeps,
  phaseId: string,
  before: ReadonlyMap<string, SeatWords> | null,
): Promise<void> {
  const round = await roundOf(deps.db, phaseId);
  const tournament = round?.tournaments;
  if (!round || !tournament) return;
  if (!isPublicTournamentEmbed(tournament)) {
    logger.log(`Dropped pool_round_drawn for ${phaseId}: hidden`);
    return;
  }
  const number = (round.round ?? 1) as PoolRound;
  const kind = storedKind(tournament.entrant_kind);
  // A team Tournament tells each member of a team, a Reserve too (ruling 1434).
  const [now, after, out, teams] = await Promise.all([
    seatWordsOf(deps.db, phaseId),
    deps.rankingAfter(tournament.id, (number - 1) as PoolRound),
    outSinceByEntrantOf(deps.db, tournament.id, kind),
    kind === 'team' ? teamAudienceOf(deps.db, tournament.id) : Promise.resolve(null),
  ]);
  const seen = { now, after, out, before };
  const lines = linesOf(number, seen, tournament.events?.timezone, teams?.names ?? null);
  if (lines.size === 0) return;

  const audience = teams ?? (await registrationAudienceOf(deps.db, [...lines.keys()]));
  const page =
    tournament.events?.slug && tournament.slug
      ? `/e/${tournament.events.slug}/t/${tournament.slug}`
      : null;
  const jobs: ScheduledNotificationJob[] = [...lines].flatMap(([id, line]) =>
    (audience.to.get(id) ?? []).map((recipient: Recipient) => ({
      kind: 'pool_round_drawn' as const,
      entityId: phaseId,
      userId: recipient.userId,
      ...poolRound(tournament.name, number),
      body: line.body,
      url: page ? `${page}${line.anchor}` : '/notifications',
      email: recipient.email,
      preference: 'swiss_round_published' as const,
    })),
  );
  if (jobs.length === 0) return;
  await deps.scheduler.sendImmediateBulk(jobs, { replace: before !== null });
  logger.log(`pool_round_drawn phase=${phaseId} recipients=${jobs.length}`);
}

/** Each Fighter's line, by Registration: her seat, or her place; none for one told already. */
function linesOf(
  number: PoolRound,
  seen: {
    now: ReadonlyMap<string, SeatWords>;
    after: RankingAfter;
    out: ReadonlyMap<string, unknown>;
    before: ReadonlyMap<string, SeatWords> | null;
  },
  zone: string | null | undefined,
  teamNames: ReadonlyMap<string, string> | null,
): Map<string, { body: string; anchor: string }> {
  const { now, after, out, before } = seen;
  // A team's members hear its name; a Fighter hears "you".
  const teamOf = (id: string) => (teamNames ? (teamNames.get(id) ?? '') : null);
  const lines = new Map<string, { body: string; anchor: string }>();
  for (const [id, seat] of now) {
    if (out.has(id) || sameSeat(before?.get(id), seat)) continue;
    const when = sessionWhen(seat.at, zone);
    lines.set(id, { body: goOnTo(number, { ...seat, when }, teamOf(id)), anchor: '#pools' });
  }
  for (const row of after.rows) {
    const id = row.entrantId;
    if (now.has(id) || out.has(id) || row.lastRound !== number - 1) continue;
    // A new draw tells only those it took out.
    if (before && !before.has(id)) continue;
    const body = roundOver(number - 1, row.rank, after.rows.length, teamOf(id));
    lines.set(id, { body, anchor: '#standings' });
  }
  return lines;
}

/** `tellRoundDrawn`, not waited for: what it throws is logged, and the write stands. */
export function tellRoundDrawnLater(
  deps: PoolRoundNoticeDeps,
  phaseId: string,
  before: ReadonlyMap<string, SeatWords> | null,
): void {
  void tellRoundDrawn(deps, phaseId, before).catch((error: unknown) => {
    logger.error(`The message at the draw of phase ${phaseId} was not sent: ${String(error)}`);
  });
}

async function roundOf(db: SupabaseClient, phaseId: string): Promise<RoundRow | null> {
  const { data, error } = await db
    .from('phases')
    .select(
      'round, tournaments(id, name, slug, status, entrant_kind, events(slug, status, event_kind, timezone))',
    )
    .eq('id', phaseId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of phases', error);
  return data as unknown as RoundRow | null;
}

/** An individual Tournament's audience: each Registration's account; one with none is told nothing. */
async function registrationAudienceOf(db: SupabaseClient, ids: string[]): Promise<Audience> {
  const contacts = await contactsOf(db, ids);
  return {
    names: null,
    to: new Map(
      [...contacts].map(([id, contact]) => [
        id,
        contact.userId ? [{ userId: contact.userId, email: contact.email }] : [],
      ]),
    ),
  };
}

/** Each Registration's account and email; one with no account is told nothing. */
async function contactsOf(
  db: SupabaseClient,
  ids: string[],
): Promise<Map<string, { userId: string | null; email: string | null }>> {
  const { data, error } = await db
    .from('registrations')
    .select('id, persons(claimed_by_user_id, email)')
    .in('id', ids);
  if (error) throw databaseFailed('the read of registrations', error);
  const rows = (data ?? []) as unknown as Array<{
    id: string;
    persons: { claimed_by_user_id: string | null; email: string | null } | null;
  }>;
  return new Map(
    rows.map((row) => [
      row.id,
      { userId: row.persons?.claimed_by_user_id ?? null, email: row.persons?.email ?? null },
    ]),
  );
}
