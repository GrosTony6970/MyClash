/**
 * The League doors over a read that fails. It is a fault, never a verdict: not "you may not", not "not
 * found", not an empty list taken as done. Each case fails one named read and checks that it ran.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf, type FailingCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { LeagueMembershipRequestsService } from './league-membership-requests.service';
import { LeaguesService } from './leagues.service';

const LEAGUE = 'league-1';
const MANAGER = 'user-manager';
const CLUB_MANAGER = 'user-club';

const LINK = {
  id: 'link-1',
  league_id: LEAGUE,
  tournament_id: 't-1',
  status: 'approved',
  'tournaments.event_id': 'event-1',
};

/** One League: Marie manages it directly, Paul through his club; one Tournament of one Event in it. */
function world(fails: FailingCall, managers = [MANAGER, 'user-other']) {
  const db = mockSupabase({
    platform_roles: { rows: [] },
    league_user_roles: {
      rows: managers.map((user_id) => ({ league_id: LEAGUE, user_id, role: 'admin' })),
    },
    organization_members: {
      rows: [{ user_id: CLUB_MANAGER, organization_id: 'club-1', role: 'admin' }],
    },
    league_organization_roles: {
      rows: [{ id: 'lor-1', league_id: LEAGUE, organization_id: 'club-1', role: 'admin' }],
    },
    organizations: {
      rows: [
        { id: 'club-1', slug: 'les-lames', name: 'Les Lames' },
        { id: 'club-9', slug: 'les-neuf', name: 'Les Neuf' },
      ],
    },
    leagues: { rows: [{ id: LEAGUE, name: 'League', slug: 'league' }] },
    league_groups: { rows: [{ id: 'group-1', league_id: LEAGUE }] },
    league_tournament_links: { rows: [LINK] },
    league_tournament_results: { rows: [] },
    league_rankings: { rows: [] },
    league_membership_requests: {
      rows: [
        {
          id: 'req-1',
          league_id: LEAGUE,
          organization_id: 'club-9',
          status: 'requested',
          requested_role: 'member',
        },
      ],
    },
    tournaments: {
      rows: [{ id: 't-1', entrant_kind: 'individual', events: { organization_id: 'club-9' } }],
    },
    events: { rows: [{ id: 'event-1', organization_id: 'club-9' }] },
  });
  const asked = failCall(db.from, fails);
  const orgs = { assertOrgRole: vi.fn(async () => undefined) };
  const leagues = new LeaguesService({ service: db.service } as never, orgs as never, {} as never);
  const requests = new LeagueMembershipRequestsService(
    { service: db.service } as never,
    orgs as never,
  );
  return { db, leagues, requests, asked };
}
type World = ReturnType<typeof world>;

const read = (table: string, columns: string): FailingCall => ({ table, verb: 'select', columns });

type Press = (w: World) => Promise<unknown>;
const CASES: Array<[door: string, call: FailingCall, press: Press, managers?: string[]]> = [
  [
    'a direct manager',
    read('league_user_roles', 'role'),
    (w) => w.leagues.assertCanManageLeague(LEAGUE, MANAGER),
  ],
  [
    'a manager by her club',
    read('league_organization_roles', 'id'),
    (w) => w.leagues.assertCanManageLeague(LEAGUE, CLUB_MANAGER),
  ],
  [
    'her own list of leagues',
    read('league_organization_roles', 'league_id, organization_id, role'),
    (w) => w.leagues.listManageable(CLUB_MANAGER),
  ],
  [
    'the managers left, by a direct grant',
    read('league_user_roles', 'user_id'),
    (w) => w.leagues.removeUserRole(LEAGUE, 'user-other', MANAGER),
  ],
  [
    // Her own access asks the clubs first; the managers left without Marie ask them second.
    'the managers left, by a club',
    { ...read('league_organization_roles', 'id'), nth: 2 },
    (w) => w.leagues.removeUserRole(LEAGUE, MANAGER, CLUB_MANAGER),
    [MANAGER],
  ],
  [
    "a group's edit",
    read('league_groups', 'league_id'),
    (w) => w.leagues.updateGroup('group-1', { name: 'A' }, MANAGER),
  ],
  [
    "a group's deletion",
    read('league_groups', 'league_id'),
    (w) => w.leagues.deleteGroup('group-1', MANAGER),
  ],
  [
    "a link's group",
    read('league_groups', 'league_id'),
    (w) => w.leagues.reviewTournamentLink('link-1', { groupId: 'group-1' }, MANAGER),
  ],
  [
    'a link',
    read('league_tournament_links', '*'),
    (w) => w.leagues.reviewTournamentLink('link-1', { status: 'approved' }, MANAGER),
  ],
  [
    'the links of an Event that leaves',
    read('league_tournament_links', 'id, tournaments!inner(event_id)'),
    (w) => w.leagues.removeEventTournamentLinks(LEAGUE, 'event-1', MANAGER),
  ],
  [
    'the Event of a recompute',
    read('events', 'organization_id'),
    (w) => w.leagues.recomputeForEvent('event-1', MANAGER),
  ],
  [
    'the Tournaments that count already',
    read('league_tournament_results', 'tournament_id'),
    (w) => w.leagues.adminStandings(LEAGUE, MANAGER),
  ],
  [
    'the slugs a clone must avoid',
    read('leagues', 'slug'),
    (w) => w.leagues.clone(LEAGUE, { seasonYear: 2027 }, MANAGER),
  ],
  [
    'a club already in the League',
    read('league_organization_roles', 'organization_id'),
    (w) => w.requests.submit('club-9', { leagueId: LEAGUE }, MANAGER),
  ],
  [
    'a request already pending',
    read('league_membership_requests', 'id'),
    (w) => w.requests.submit('club-9', { leagueId: LEAGUE }, MANAGER),
  ],
  [
    'a direct reviewer',
    read('league_user_roles', 'role'),
    (w) => w.requests.review('req-1', { status: 'rejected' }, MANAGER),
  ],
  [
    'the clubs of a reviewer',
    read('organization_members', 'organization_id, role'),
    (w) => w.requests.review('req-1', { status: 'rejected' }, CLUB_MANAGER),
  ],
  [
    'a reviewer by her club',
    read('league_organization_roles', 'id'),
    (w) => w.requests.review('req-1', { status: 'rejected' }, CLUB_MANAGER),
  ],
];

beforeEach(quietFailedCalls);
afterEach(() => vi.restoreAllMocks());

describe('a League read that fails', () => {
  it.each(CASES)('%s: a fault, and nothing is written', async (_door, call, press, managers) => {
    const w = world(call, managers);

    const failure = await press(w).then(
      (answer) => answer,
      (thrown: unknown) => thrown,
    );

    expect(w.asked()).toBe(true);
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe(lostOf(`the read of ${call.table}`));
    expect(w.db.writes).toEqual([]);
  });

  it('a manager and her club keep their access, and a stranger her refusal', async () => {
    const none = read('league_user_roles', 'no such read');
    const { leagues } = world(none);
    await expect(leagues.assertCanManageLeague(LEAGUE, MANAGER)).resolves.toBeUndefined();
    await expect(leagues.assertCanManageLeague(LEAGUE, CLUB_MANAGER)).resolves.toBeUndefined();
    await expect(leagues.assertCanManageLeague(LEAGUE, 'stranger')).rejects.toThrow(
      'League admin access required',
    );
  });
});

// The club of an approved Tournament gets its access, or the manager reads that it did not.
describe('an approval', () => {
  it('grants nothing when a check refuses it', async () => {
    const { db, leagues } = world(read('league_groups', 'no such read'));

    await expect(
      leagues.reviewTournamentLink('link-1', { status: 'approved', groupId: 'group-9' }, MANAGER),
    ).rejects.toThrow('Group group-9 does not belong to league');
    expect(db.writes).toEqual([]);
  });

  it.each<[FailingCall, string]>([
    [read('tournaments', 'events ( organization_id )'), 'the read of tournaments'],
    [
      { table: 'league_organization_roles', verb: 'upsert' },
      'the write of league_organization_roles',
    ],
  ])('whose %o fails is a fault, and a second one repairs it', async (call, what) => {
    const { db, leagues, asked } = world(call);
    const approve = () => leagues.reviewTournamentLink('link-1', { status: 'approved' }, MANAGER);

    await expect(approve()).rejects.toThrow(lostOf(what));
    expect(asked()).toBe(true);
    // The link is still asked for, so its Approve button is there after a reload.
    expect(writesTo(db, 'league_tournament_links')).toEqual([]);

    await expect(approve()).resolves.toMatchObject({ id: 'link-1' });
    const grants = writesTo(db, 'league_organization_roles');
    expect(grants.map((write) => write.row)).toEqual([
      { league_id: LEAGUE, organization_id: 'club-9', role: 'member' },
    ]);
  });
});
