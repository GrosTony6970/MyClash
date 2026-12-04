import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import {
  ANNA,
  BEN,
  GONE,
  GP_ANNA,
  LINK_SELECT,
  LINK_TABLES,
  LYON,
  SLOTS,
  ZOE,
  profileEmbed,
} from '../matches/team-scorers.fixtures';
import { fighterSlugsOf } from './team-member-links';

/**
 * Which member rows of a team link to a public fighter page (slice 4 plan, A5; call 19): the two
 * rules of `withFighterSlugs` run for real over seeded tables. Lyon's rows (`SLOTS`): Anna (a public
 * profile), Ben and Chloé (no Global Person), Zoé (left the team; her only other entry is in a
 * draft Tournament), a force-deleted member; and two members whose profile the public may know of
 * but whose page is gone: one erased, one merged into Anna's.
 */

const AT = '2026-11-20T10:00:00.000Z';

const member = (id: string, profile: ReturnType<typeof profileEmbed>) => ({
  id,
  position: 1,
  person_id: `person-${id}`,
  retired_at: null,
  team_id: LYON,
  tournament_id: 'tournament-1',
  persons: {
    given_name: profile.display_name,
    family_name: '',
    global_person_id: profile.id,
    global_persons: profile,
  },
});
const ERASED = 'slot-erased';
const MERGED = 'slot-merged';

/** Each claimed by an account: the public may know of them, whatever their entries. */
const claimed = (id: string) => ({ id, claimed_by_user_id: `u-${id}`, made_outside_roster: false });

function seed() {
  const db = mockSupabase({
    team_slots: {
      rows: [
        ...SLOTS,
        member(
          ERASED,
          profileEmbed('gp-erased', 'Eve Martin', 'eve-martin', { account_deleted_at: AT }),
        ),
        member(
          MERGED,
          profileEmbed('gp-merged', 'Ada Martin', 'ada-martin', { merged_into_id: GP_ANNA }),
        ),
      ],
    },
    ...LINK_TABLES,
    global_persons: {
      rows: [...LINK_TABLES.global_persons.rows, claimed('gp-erased'), claimed('gp-merged')],
    },
  });
  return { db, links: (ids: string[]) => fighterSlugsOf(db as never, ids) };
}

describe('fighterSlugsOf', () => {
  it('reads each member row with its Person`s Global Person, by id, in pages', async () => {
    const { db, links } = seed();

    // No public profile among them: the link rule's own reads of `team_slots` stay out.
    await links([BEN, GONE, BEN]);

    // Each page of the read (`readEveryRowInChunks`) asks the same.
    expect(new Set(selectsFor(db.from, 'team_slots'))).toEqual(new Set([LINK_SELECT]));
    expect(
      new Set(filtersFor(db.from, 'team_slots', 'in').map((args) => JSON.stringify(args))),
    ).toEqual(new Set([JSON.stringify(['id', [BEN, GONE]])]));
    expect(filtersFor(db.from, 'team_slots', 'order')[0]).toEqual(['id']);
  });

  it('a live member with a public profile: the slug of her page', async () => {
    const { links } = seed();

    await expect(links([ANNA])).resolves.toEqual(new Map([[ANNA, 'anna-martin']]));
  });

  it('no Global Person, and a force-deleted member: no slug, never asked about, no fault', async () => {
    const { db, links } = seed();

    await expect(links([BEN, GONE])).resolves.toEqual(new Map());
    // The link rule reads a profile it is handed unguarded: none is handed to it.
    expect(queriedTables(db.from)).not.toContain('global_persons');

    await expect(links([ANNA, BEN, GONE])).resolves.toEqual(new Map([[ANNA, 'anna-martin']]));
  });

  it('a member who left, whose only other entry is in a draft Tournament: no slug', async () => {
    const { links } = seed();

    // Her profile is live (`zoe-martin`): the public may not know of it (ruling 174).
    await expect(links([ZOE, ANNA])).resolves.toEqual(new Map([[ANNA, 'anna-martin']]));
  });

  it('an erased profile: no slug, read with the columns that say so', async () => {
    const { db, links } = seed();

    await expect(links([ERASED])).resolves.toEqual(new Map());
    // The mock answers every column whatever is selected: only the select string sees the
    // profile's state left out of the read.
    expect(new Set(selectsFor(db.from, 'team_slots'))).toEqual(new Set([LINK_SELECT]));
  });

  it('a profile merged into another: no slug', async () => {
    const { links } = seed();

    await expect(links([MERGED])).resolves.toEqual(new Map());
  });

  it('no member: nothing read', async () => {
    const { db, links } = seed();

    await expect(links([])).resolves.toEqual(new Map());
    expect(queriedTables(db.from)).toEqual([]);
  });

  it('a failed read is a fault, never a page with no link', async () => {
    quietFailedCalls();
    const { db, links } = seed();
    failCall(db.from, { table: 'team_slots', verb: 'select' });

    await expect(links([ANNA])).rejects.toEqual(
      new OwnWordsError(lostOf('the read of team_slots')),
    );
  });
});
