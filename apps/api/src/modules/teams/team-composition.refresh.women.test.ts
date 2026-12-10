/**
 * "Refresh ratings" beside a women rule (slice 7b, closing review part 2 m4). The refresh judges
 * the teams before and after its call, and each judgement reads the genders: a refresh that moves
 * a rating must leave an accepted women finding as it was, and read no Reserve's gender (ruling
 * 1222). The real `TeamCompositionService` over the seeded rows, as `team-composition.refresh.test.ts`.
 *
 * The story: Marc's team Tournament (longsword) holds a cap of 4500 on the 3 best and "women on the
 * seats, at least 1". Lyon names three men on its seats and Dora, a woman, as its Reserve; Marc
 * accepted Lyon under the women rule. Anna's rating moves from 1400 to 1450.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import { GENDER_SELECT } from './composition/gender-facts';
import {
  bodyOf,
  frozen,
  LYON,
  P,
  rosterKeyOfBody,
  setup,
  snapshotOf,
  T,
  type World,
} from './teams.members.composition.fixtures';

/** The list as an organiser reads it: every finding (C12). */
const ORGANISER = async () => true;
const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1000 };
const MAN = { gender_category: 'man' };

const LYON_MEN: World = {
  tournament: { team_rules: [CAP, { kind: 'women', min: 1 }] },
  teams: [{ id: LYON, size: 3, seats: ['anna', 'chloe', 'ben'], reserves: ['dora'] }],
  people: { anna: MAN, chloe: MAN, ben: MAN, dora: { gender_category: 'woman' } },
  ratings: [
    frozen(LYON, 'anna', 'longsword', 1400),
    frozen(LYON, 'chloe', 'longsword', 1400),
    frozen(LYON, 'ben', 'longsword', 1400),
  ],
  exceptions: [
    {
      id: 'x-women',
      team_id: LYON,
      kind: 'women',
      status: 'breaks',
      roster_key: rosterKeyOfBody(bodyOf(3, ['anna', 'chloe', 'ben'], ['dora'])),
      rule_key: 'women|min=1',
    },
  ],
  snapshot: snapshotOf({ anna: 1450, chloe: 1400, ben: 1400 }),
};

describe('a refresh beside a women rule', () => {
  it('Lyon not named, still accepted; the genders of its Slot holders read before and after', async () => {
    const { db, teams, composition } = setup(LYON_MEN);
    expect((await composition.refreshRatings(T)).acceptedMoved).toEqual([]);
    // One paged read before the call and one after (a page, then the empty page): never Dora.
    const holders = [P.anna, P.chloe, P.ben];
    expect(selectsFor(db.from, 'persons')).toEqual(Array(4).fill(GENDER_SELECT));
    expect(filtersFor(db.from, 'persons', 'in')).toEqual(Array(4).fill(['id', holders]));
    expect((await teams.list(T, ORGANISER))[0]?.composition).toMatchObject({
      verdict: 'accepted',
      findings: [
        { kind: 'team_rating_total', status: 'meets' },
        { kind: 'women', status: 'breaks', numbers: { count: 0 }, accepted: true },
      ],
    });
  });
});
