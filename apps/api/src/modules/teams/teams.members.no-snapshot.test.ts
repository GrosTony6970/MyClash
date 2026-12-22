/**
 * Call 42 at the members write (slice 7a): before the first HEMA Ratings sync on this stack there
 * is no snapshot row. That is "ratings not read" (Call 33), never "unrated": a null rating row would
 * say the member has no rating, which nobody knows yet. The real `replaceMembers` and the real
 * `HemaRatingsService` over an empty snapshot table.
 *
 * The story: the stack was wiped and Marc's team Tournament restored before the 03:30 sync. He
 * names Ben on Lyon (cap 4500 on the 3 best).
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../common/testing/supabase-chain';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  asRead,
  bodyOf,
  frozen,
  LYON,
  P,
  setup,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1000 };

/** Lyon of 3: Anna and Chloé kept with their frozen ratings; no snapshot row at all. */
const NO_SNAPSHOT: World = {
  tournament: { team_rules: [CAP] },
  teams: [{ id: LYON, size: 3, seats: ['anna', 'chloe'] }],
  ratings: [frozen(LYON, 'anna', 'longsword', 1490), frozen(LYON, 'chloe', 'longsword', 1500)],
  snapshot: { rows: [] },
};

function save(world: World, body = bodyOf(3, ['anna', 'chloe', 'ben'])) {
  const { db, teams } = setup(world);
  return { db, saved: teams.replaceMembers(T, LYON, asRead(world, LYON, body), USER) };
}

describe('Call 42: no snapshot row yet at a members save', () => {
  it('saved, no rating row for Ben, the answer says so, and Ben shows missing data', async () => {
    const said = warningsOf('TeamMembersCheck');
    const { db, saved } = save(NO_SNAPSHOT);
    const answer = await saved;
    expect(db.rpc.mock.calls[0]?.[1]?.['p_ratings']).toEqual([]);
    expect(answer.ratingsNotRead).toBe(true);
    expect(answer.composition?.findings).toMatchObject([
      { status: 'missing', reason: 'rating_not_taken', personIds: [P.ben] },
    ]);
    expect(said()).toEqual([
      'ratings not taken at a team roster save, no HEMA Ratings snapshot yet',
    ]);
  });

  it('asks whether a snapshot exists by one row of the history, and reads no snapshot', async () => {
    const { db, saved } = save(NO_SNAPSHOT);
    await saved;
    expect(selectsFor(db.from, 'hema_ratings_snapshots')).toEqual(['id, synced_at, fighter_count']);
    expect(filtersFor(db.from, 'hema_ratings_snapshots', 'order')).toEqual([
      ['synced_at', { ascending: false }],
    ]);
    expect(filtersFor(db.from, 'hema_ratings_snapshots', 'limit')).toEqual([[1]]);
  });

  it('nobody to rate (Anna and Chloé kept, seat 3 empty): nothing asked, nothing said', async () => {
    const { db, saved } = save(NO_SNAPSHOT, bodyOf(3, ['anna', 'chloe']));
    expect((await saved).ratingsNotRead).toBe(false);
    expect(queriedTables(db.from)).not.toContain('hema_ratings_snapshots');
  });
});

describe('a member with no HEMA Ratings id is unrated, snapshot or not', () => {
  it('Zoé on seat 3: her unrated row is sent, nothing asked, the cap meets', async () => {
    const { db, saved } = save(NO_SNAPSHOT, bodyOf(3, ['anna', 'chloe', 'zoe']));
    const answer = await saved;
    expect(db.rpc.mock.calls[0]?.[1]?.['p_ratings']).toEqual([
      { person_id: P.zoe, weapon: 'longsword', rating: null },
    ]);
    expect(answer.ratingsNotRead).toBe(false);
    expect(queriedTables(db.from)).not.toContain('hema_ratings_snapshots');
    // 1490 + 1500 + 1000 (unrated counts 1000) = 3990.
    expect(answer.composition?.findings).toMatchObject([
      { status: 'meets', numbers: { total: 3990 } },
    ]);
  });

  it('Zoé and Ben new: Zoé is sent unrated, Ben waits for the snapshot', async () => {
    const { db, saved } = save(NO_SNAPSHOT, bodyOf(3, ['anna', 'zoe', 'ben']));
    const answer = await saved;
    expect(db.rpc.mock.calls[0]?.[1]?.['p_ratings']).toEqual([
      { person_id: P.zoe, weapon: 'longsword', rating: null },
    ]);
    expect(answer.ratingsNotRead).toBe(true);
    expect(answer.composition?.findings).toMatchObject([
      { status: 'missing', reason: 'rating_not_taken', personIds: [P.ben] },
    ]);
  });
});
