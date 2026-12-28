import { describe, it, expect } from 'vitest';
import { computeEventReadiness } from './event-readiness';
import {
  baseRows,
  find,
  levelOf,
  onlyTournament,
  readySnapshot,
  readyTournament,
} from './event-readiness.fixtures';

describe('computeEventReadiness — the scorekeepers and the late Fighters', () => {
  it('warns of the pistes nobody may score on, with their count', () => {
    const check = find(
      computeEventReadiness(readySnapshot({ licesWithoutScorer: 1 })).checks,
      'pisteScorers',
    );
    expect(check).toMatchObject({
      level: 'warn',
      values: { missing: 1, total: 2 },
      tournamentId: null,
    });
    expect(levelOf(readySnapshot(), 'pisteScorers')).toBe('ok');
  });

  it('asks nothing of an Event with no piste, or no Tournament', () => {
    expect(levelOf(readySnapshot({ liceCount: 0 }), 'pisteScorers')).toBeUndefined();
    expect(levelOf(readySnapshot({ tournaments: [] }), 'pisteScorers')).toBeUndefined();
  });

  it('says the disqualifications to decide, and nothing when there is none', () => {
    const waiting = readySnapshot({ pendingReviewCount: 2 });
    expect(find(computeEventReadiness(waiting).checks, 'penaltyReviews')).toMatchObject({
      level: 'warn',
      values: { count: 2 },
    });
    expect(levelOf(readySnapshot(), 'penaltyReviews')).toBeUndefined();
  });

  it('warns of the Fighters no Pool holds, once there are Pools', () => {
    const late = readySnapshot({ tournaments: [readyTournament({ fightersInNoPool: 3 })] });
    expect(find(computeEventReadiness(late).checks, 'pooledFighters')).toMatchObject({
      level: 'warn',
      values: { missing: 3 },
    });
    const undrawn = readySnapshot({
      tournaments: [readyTournament({ poolCount: 0, fightersInNoPool: 16 })],
    });
    expect(levelOf(undrawn, 'pooledFighters')).toBeUndefined();
    // Its Pools hold teams: a Fighter of a team is in none by himself.
    const team = readySnapshot({
      tournaments: [readyTournament({ entrantKind: 'team', teamCount: 4 })],
    });
    expect(levelOf(team, 'pooledFighters')).toBeUndefined();
  });
});

describe('buildReadinessSnapshot — Fighters in no Pool', () => {
  it('counts the one added after the draw, and not one who waits or left', () => {
    const tournament = onlyTournament(
      baseRows({
        registrations: [
          { id: 'r-per1', tournament_id: 't1', person_id: 'per1', status: 'confirmed' },
          { id: 'r-late', tournament_id: 't1', person_id: 'late', status: 'confirmed' },
          { id: 'r-wait', tournament_id: 't1', person_id: 'wait', status: 'waitlist' },
          { id: 'r-out', tournament_id: 't1', person_id: 'out', status: 'withdrawn' },
        ],
      }),
    );
    expect(tournament.fightersInNoPool).toBe(1);
  });
});

describe('buildReadinessSnapshot — pool referee coverage', () => {
  it('counts a pool-scoped assignment', () => {
    expect(onlyTournament(baseRows()).poolsShortOfReferees).toBe(0);
  });

  const onBout = (match_id: string, person_id = 'ref', role = 'arbitre_declarant') => ({
    pool_id: null,
    match_id,
    person_id,
    role,
  });

  it('holds a place bout by bout, by one person or by two who share the Pool', () => {
    const shared = onlyTournament(
      baseRows({ refereeAssignments: [onBout('m1', 'Paul'), onBout('m2', 'Marc')] }),
    );
    expect(shared.emptyRefereePlaces).toBe(0);
    const half = onlyTournament(baseRows({ refereeAssignments: [onBout('m2')] }));
    expect(half).toMatchObject({ poolsShortOfReferees: 1, emptyRefereePlaces: 1 });
  });

  const THREE = new Map([
    ['t1', [['arbitre_declarant'], ['arbitre_assesseur'], ['arbitre_table']]],
  ]);

  it('counts the empty places: one person in one of three roles leaves two', () => {
    const tournament = onlyTournament(baseRows({ poolPlaces: THREE }));
    expect(tournament).toMatchObject({ poolsShortOfReferees: 1, emptyRefereePlaces: 2 });
    // One person who holds two roles holds two places.
    const two = onlyTournament(
      baseRows({
        poolPlaces: THREE,
        refereeAssignments: ['arbitre_declarant', 'arbitre_table'].map((role) => ({
          pool_id: 'p1',
          match_id: null,
          person_id: 'ref',
          role,
        })),
      }),
    );
    expect(two.emptyRefereePlaces).toBe(1);
  });

  it('fills a place with a role it takes: two people in one role leave the others empty', () => {
    const inPool = (person_id: string, role: string) => ({
      ...{ pool_id: 'p1', match_id: null, person_id, role },
    });
    const twice = onlyTournament(
      baseRows({
        poolPlaces: THREE,
        refereeAssignments: [
          inPool('ref', 'arbitre_declarant'),
          inPool('Marc', 'arbitre_declarant'),
        ],
      }),
    );
    expect(twice.emptyRefereePlaces).toBe(2);
    // The place that takes one role alone is filled first, whichever comes first in the Staffing.
    const open = onlyTournament(
      baseRows({
        poolPlaces: new Map([
          ['t1', [['arbitre_table', 'arbitre_declarant'], ['arbitre_declarant']]],
        ]),
        refereeAssignments: [inPool('ref', 'arbitre_declarant'), inPool('Marc', 'arbitre_table')],
      }),
    );
    expect(open.emptyRefereePlaces).toBe(0);
  });

  it('asks for nobody where Staffing gives a Pool no place', () => {
    const none = onlyTournament(
      baseRows({ poolPlaces: new Map([['t1', []]]), refereeAssignments: [] }),
    );
    expect(none.emptyRefereePlaces).toBe(0);
  });

  it('reports an unstaffed pool', () => {
    const tournament = onlyTournament(baseRows({ refereeAssignments: [] }));
    expect(tournament.poolCount).toBe(1);
    expect(tournament.poolsShortOfReferees).toBe(1);
  });

  it('counts only the pools left uncovered when several exist', () => {
    const tournament = onlyTournament(
      baseRows({
        pools: [
          { id: 'p1', phase_id: 'ph-pool' },
          { id: 'p2', phase_id: 'ph-pool' },
          { id: 'p3', phase_id: 'ph-pool' },
        ],
        refereeAssignments: [
          { pool_id: 'p2', match_id: null, person_id: 'ref', role: 'arbitre_declarant' },
        ],
      }),
    );
    expect(tournament.poolCount).toBe(3);
    expect(tournament.poolsShortOfReferees).toBe(2);
  });

  it('ignores an assignment pointing at a match outside the event’s pools', () => {
    const tournament = onlyTournament(
      baseRows({
        refereeAssignments: [
          { pool_id: null, match_id: 'stranger', person_id: 'ref', role: 'arbitre_declarant' },
        ],
      }),
    );
    expect(tournament.poolsShortOfReferees).toBe(1);
  });
});

describe('buildReadinessSnapshot — pool match scheduling', () => {
  it('treats a match as scheduled only with BOTH a piste and a time', () => {
    const tournament = onlyTournament(
      baseRows({
        matches: [
          {
            id: 'm1',
            phase_id: 'ph-pool',
            status: 'scheduled',
            pool_id: 'p1',
            lice_id: 'l1',
            scheduled_at: '2026-08-01T09:00:00Z',
          },
          {
            id: 'm2',
            phase_id: 'ph-pool',
            status: 'scheduled',
            pool_id: 'p1',
            lice_id: null,
            scheduled_at: '2026-08-01T09:20:00Z',
          },
          {
            id: 'm3',
            phase_id: 'ph-pool',
            status: 'scheduled',
            pool_id: 'p1',
            lice_id: 'l1',
            scheduled_at: null,
          },
          {
            id: 'm4',
            phase_id: 'ph-pool',
            status: 'scheduled',
            pool_id: 'p1',
            lice_id: null,
            scheduled_at: null,
          },
        ],
      }),
    );
    expect(tournament.boutCount).toBe(4);
    expect(tournament.unplacedBoutCount).toBe(3);
  });

  it('counts the bouts of every phase, and asks no piste of one already fought', () => {
    const tournament = onlyTournament(
      baseRows({
        phases: [
          { id: 'ph-pool', tournament_id: 't1', type: 'pool' },
          { id: 'ph-elim', tournament_id: 't1', type: 'single_elim' },
        ],
        matches: [
          {
            id: 'm1',
            phase_id: 'ph-pool',
            status: 'scheduled',
            pool_id: 'p1',
            lice_id: 'l1',
            scheduled_at: '2026-08-01T09:00:00Z',
          },
          {
            id: 'b1',
            phase_id: 'ph-elim',
            status: 'scheduled',
            pool_id: null,
            lice_id: null,
            scheduled_at: null,
          },
          {
            id: 'b2',
            phase_id: 'ph-elim',
            status: 'completed',
            pool_id: null,
            lice_id: null,
            scheduled_at: null,
          },
          {
            id: 'b3',
            phase_id: 'ph-elim',
            status: 'voided',
            pool_id: null,
            lice_id: null,
            scheduled_at: null,
          },
        ],
      }),
    );
    expect(tournament.boutCount).toBe(3);
    expect(tournament.unplacedBoutCount).toBe(1);
  });
});
