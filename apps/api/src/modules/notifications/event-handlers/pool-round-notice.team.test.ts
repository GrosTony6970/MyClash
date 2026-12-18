/**
 * The message at the draw of pool round 2 of a team Tournament (`pool-round-notice.ts`; slice 6,
 * ruling 1434). Round 1 ranked teams Lyon, Paris, Nice and Metz. Lyon and Paris go on to Pool 5,
 * their bout on Piste 1 at 13:30 in Paris. Nice did not go on. Metz withdrew. Lyon is Ann (a Slot)
 * and Bob (a Reserve); Paris is Cleo; Nice is Dan, who has no account, and Eve.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { mockSupabase, selectsFor } from '../../../common/testing/supabase-chain';
import { oneRoundAfter } from '../../phases/ranking-after.fixtures';
import type { ScheduledNotificationJob } from '../../../workers/notification-scheduler.worker';
import { tellRoundDrawn, type SeatWords } from './pool-round-notice';

type SendBulk = (
  jobs: ScheduledNotificationJob[],
  options?: { replace?: boolean },
) => Promise<void>;

const T = 't-1';
const RANKED = ['lyon', 'paris', 'nice', 'metz'];
const AT = '2026-12-19T12:30:00Z';
const NAMES: Record<string, string> = { lyon: 'Lyon', paris: 'Paris', nice: 'Nice', metz: 'Metz' };
const MEMBERS: Record<string, Array<[string, number | null]>> = {
  lyon: [
    ['ann', 1],
    ['bob', null],
  ],
  paris: [['cleo', 1]],
  nice: [
    ['dan', 1],
    ['eve', 2],
  ],
  metz: [['finn', 1]],
};
const ACCOUNT: Record<string, string | null> = {
  ann: 'u-ann',
  bob: 'u-bob',
  cleo: 'u-cleo',
  dan: null,
  eve: 'u-eve',
  finn: 'u-finn',
};

const team = (id: string, members = MEMBERS) => ({
  id,
  tournament_id: T,
  name: NAMES[id],
  slug: id,
  size: 2,
  seed: null,
  color: null,
  logo_url: null,
  out_status: id === 'metz' ? 'withdrawn' : null,
  out_since: id === 'metz' ? AT : null,
  team_slots: members[id]!.map(([person, position]) => ({
    id: `slot-${person}`,
    position,
    person_id: person,
    is_captain: false,
    retired_at: null,
    persons: { given_name: person, family_name: 'Doe', global_person_id: null },
  })),
});

/** Round 2 of Lyon's relay, a team Tournament. */
const ROUND_2 = {
  id: 'r2',
  round: 2,
  tournaments: {
    id: T,
    name: 'Relay',
    slug: 'relay',
    status: 'published',
    entrant_kind: 'team',
    events: {
      slug: 'lyon',
      status: 'published',
      event_kind: 'standard',
      timezone: 'Europe/Paris',
    },
  },
};

/** Pool 5: Lyon and Paris, their bout on Piste 1. */
const POOL_5 = {
  phase_id: 'r2',
  name: 'Pool 5',
  tier: null,
  pool_members: [
    { registration_id: null, team_id: 'lyon' },
    { registration_id: null, team_id: 'paris' },
  ],
  matches: [
    {
      red_registration_id: null,
      blue_registration_id: null,
      red_team_id: 'lyon',
      blue_team_id: 'paris',
      scheduled_at: AT,
      lices: { name: 'Piste 1' },
    },
  ],
};

function world(before: ReadonlyMap<string, SeatWords> | null = null, members = MEMBERS) {
  const supabase = mockSupabase({
    phases: { rows: [ROUND_2] },
    pools: { rows: [POOL_5] },
    teams: { rows: RANKED.map((id) => team(id, members)) },
    persons: {
      rows: Object.keys(ACCOUNT).map((id) => ({
        id,
        claimed_by_user_id: ACCOUNT[id],
        email: `${id}@example.com`,
      })),
    },
  });
  const scheduler = { sendImmediateBulk: vi.fn<SendBulk>(async () => undefined) };
  const after = oneRoundAfter(RANKED, [{ poolId: 'pool-1', ids: RANKED }]);
  const deps = {
    db: supabase.service as never,
    scheduler,
    rankingAfter: vi.fn(async () => after),
  };
  return { deps, scheduler, supabase, before };
}

function told(scheduler: { sendImmediateBulk: Mock<SendBulk> }) {
  const jobs = scheduler.sendImmediateBulk.mock.calls.flatMap(([sent]) => sent);
  return Object.fromEntries(jobs.map((job) => [job.userId, [job.body, job.email]]));
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const LYON =
  'Votre équipe Lyon passe au tour de poules 2 : Pool 5, Piste 1, sam. 19 déc., 13:30. / ' +
  'Your team Lyon goes on to pool round 2: Pool 5, Piste 1, Sat 19 Dec, 13:30.';
const PARIS =
  'Votre équipe Paris passe au tour de poules 2 : Pool 5, Piste 1, sam. 19 déc., 13:30. / ' +
  'Your team Paris goes on to pool round 2: Pool 5, Piste 1, Sat 19 Dec, 13:30.';
const NICE =
  'Le tour de poules 1 est terminé : votre équipe Nice est 3 sur 4. / ' +
  'Pool round 1 is over: your team Nice is 3 of 4.';

describe('the draw of a team Tournament’s round 2 (ruling 1434)', () => {
  it('tells every member of each team, a Reserve too, its team’s seat or place', async () => {
    const { deps, scheduler, supabase } = world();

    await tellRoundDrawn(deps, 'r2', null);

    expect(told(scheduler)).toEqual({
      'u-ann': [LYON, 'ann@example.com'],
      'u-bob': [LYON, 'bob@example.com'],
      'u-cleo': [PARIS, 'cleo@example.com'],
      'u-eve': [NICE, 'eve@example.com'],
      // Dan has no account; Metz withdrew: Finn is not told.
    });
    expect(selectsFor(supabase.from, 'phases')).toEqual([
      'round, tournaments(id, name, slug, status, entrant_kind, events(slug, status, event_kind, timezone))',
    ]);
    expect(selectsFor(supabase.from, 'pools')).toEqual([
      'name, tier, pool_members(registration_id, team_id), matches(red_registration_id, blue_registration_id, red_team_id, blue_team_id, scheduled_at, lices(name))',
    ]);
    expect(selectsFor(supabase.from, 'persons')).toEqual(['id, claimed_by_user_id, email']);
  });

  it('a team with no named member: nobody of it is told, nothing thrown, the others told', async () => {
    const { deps, scheduler } = world(null, { ...MEMBERS, nice: [] });

    await tellRoundDrawn(deps, 'r2', null);

    expect(Object.keys(told(scheduler)).sort()).toEqual(['u-ann', 'u-bob', 'u-cleo']);
  });

  it('a new draw tells only the members of the teams whose seat changed', async () => {
    const same: SeatWords = { pool: 'Pool 5', tier: null, piste: 'Piste 1', at: AT };
    const before = new Map([
      ['lyon', same],
      ['paris', { ...same, pool: 'Pool 6' }],
    ]);
    const { deps, scheduler } = world();

    await tellRoundDrawn(deps, 'r2', before);

    expect(Object.keys(told(scheduler)).sort()).toEqual(['u-cleo']);
  });
});
