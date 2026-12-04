import { afterEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import { LINK_SELECT } from '../matches/team-scorers.fixtures';
import { pseudonymFor } from '../privacy/erasure-redaction';
import {
  ANNA,
  BEN,
  CHLOE,
  EVENT,
  GP_KIM,
  KIM,
  TOURNAMENT,
  door,
  req,
} from './public-teams.fixtures';

/**
 * A team's page links each member, and each row of who scored, to the person's public fighter
 * page, and only where that page answers (slice 4 plan, A5; call 19). Lyon: Anna has a public
 * profile; Ben and Chloé have no Global Person. Nice: Kim's profile was anonymised. The link
 * rule (`withFighterSlugs`) runs for real over seeded tables.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a team`s page: the links to the fighter pages (call 19)', () => {
  it('links a member with a public profile; one with no Global Person is no link, and no fault', async () => {
    const { controller } = door();

    const { team } = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(team.members).toEqual([
      { name: 'Anna Martin', position: 1, captain: false, fighterSlug: 'anna-martin' },
      { name: 'Ben Martin', position: 2, captain: false, fighterSlug: null },
      { name: 'Chloé Martin', position: null, captain: true, fighterSlug: null },
    ]);
  });

  it('links the rows of who scored the same way', async () => {
    const { controller } = door();

    const { scorers } = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(scorers?.rows.map((row) => [row.name, row.fighterSlug])).toEqual([
      ['Anna Martin', 'anna-martin'],
      ['Ben Martin', null],
      ['Chloé Martin', null],
    ]);
  });

  it('reads the Global Persons of the members and of the team`s stamped rows, once', async () => {
    const { controller, db } = door();

    await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    // A read pages on until an empty page (`readEveryRowById`): each page after the first
    // starts past a row (`gt`), so a read is a link select with no `gt`.
    const firstPages = db.from.mock.calls.filter(([table], index) => {
      const chain = db.from.mock.results[index]?.value;
      return (
        table === 'team_slots' &&
        chain?.select.mock.calls[0]?.[0] === LINK_SELECT &&
        chain.gt.mock.calls.length === 0
      );
    });
    expect(firstPages).toHaveLength(1);
    expect(selectsFor(db.from, 'team_slots')).toContain(LINK_SELECT);
    expect(filtersFor(db.from, 'team_slots', 'in')[0]).toEqual(['id', [ANNA, BEN, CHLOE]]);
  });

  it('an anonymised member: the pseudonym her Person holds, and no link', async () => {
    const { controller } = door();

    const { team } = await controller.page(EVENT, TOURNAMENT, 'nice', req());

    expect(team.members).toEqual([
      { name: pseudonymFor(GP_KIM), position: 1, captain: false, fighterSlug: null },
    ]);
    expect(team.members[0]!.name).toMatch(/^Removed profile [0-9a-f]{8}$/);
    expect(JSON.stringify(team)).not.toContain(KIM);
  });
});
