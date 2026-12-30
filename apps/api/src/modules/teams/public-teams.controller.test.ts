import { NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import {
  EVENT,
  LYON,
  MEMBER,
  PARIS,
  SOLO,
  TEST_EVENT,
  TOURNAMENT,
  door,
  req,
} from './public-teams.fixtures';

/**
 * `GET events/:eventSlug/tournaments/:tournamentSlug/teams` and `…/teams/:teamSlug` (slice 4 plan,
 * A4; calls 8, 18, 20): who may read them, and what they answer. The gates, the scorer and the
 * names run for real over seeded tables; the mocks ignore the projection, so each select string is
 * asserted.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const EVENT_SELECT = 'id, status, organization_id, event_kind';
const TOURNAMENT_SELECT = 'id, name, status, entrant_kind';
const BOUT_SELECT =
  'id, status, red_team_id, blue_team_id, winner_team_id, end_reason, red_score, blue_score, ' +
  'match_number_label, scheduled_at, ' +
  'red_round_wins, blue_round_wins, rounds_json, current_round, ' +
  'red_team:teams!matches_red_team_id_fkey(id,name,color,logo_url),' +
  'blue_team:teams!matches_blue_team_id_fkey(id,name,color,logo_url), ' +
  'phases!inner(type,tournament_id,config_json,tournaments(weapon,name)),' +
  'pools(sort_order),bracket_slots(round),swiss_rounds(round_number), ' +
  'match_rules(ruleset_code, ruleset_version, ruleset_config, scoring_config_json), ' +
  'match_forfeits(score_policy, reason, voided_at, replaced_at)';

/** A team's keys on the wire, sorted (call 18; `outStatus`: slice 8, ruling 1343). */
const TEAM_KEYS = [
  ...['captainName', 'colour', 'logoUrl', 'members', 'name'],
  ...['outStatus', 'sideId', 'size', 'slug'],
];

const eventUnknown = (slug: string) => new NotFoundException(`Event "${slug}" not found`);
const tournamentUnknown = (slug: string) => new NotFoundException(`Tournament ${slug} not found`);

describe('the gates (call 20): one 404 per level', () => {
  it('reads the Event by its slug, with `event_kind`, and the Tournament by its slug in it', async () => {
    const { controller, db } = door();

    await controller.list(EVENT, TOURNAMENT, req());

    expect(selectsFor(db.from, 'events')).toEqual([EVENT_SELECT]);
    expect(filtersFor(db.from, 'events', 'eq')).toEqual([['slug', EVENT]]);
    expect(selectsFor(db.from, 'tournaments')).toEqual([TOURNAMENT_SELECT]);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([
      ['event_id', 'event-1'],
      ['slug', TOURNAMENT],
    ]);
  });

  it('an unknown Event slug is a 404 in the Event`s words', async () => {
    const { controller } = door();

    await expect(controller.list('nope', TOURNAMENT, req())).rejects.toEqual(eventUnknown('nope'));
    await expect(controller.page('nope', TOURNAMENT, 'lyon', req())).rejects.toEqual(
      eventUnknown('nope'),
    );
  });

  it('a TEST Event is a 404 in the Event`s words, read with its `event_kind`', async () => {
    const { controller, db } = door();

    await expect(controller.list(TEST_EVENT, TOURNAMENT, req())).rejects.toEqual(
      eventUnknown(TEST_EVENT),
    );
    await expect(controller.page(TEST_EVENT, TOURNAMENT, 'lyon', req())).rejects.toEqual(
      eventUnknown(TEST_EVENT),
    );
    // The mock answers every column whatever is selected: without `event_kind` in the read, the
    // row would read as a standard Event (`isPublicEvent` is fail-visible).
    expect(selectsFor(db.from, 'events')).toEqual([EVENT_SELECT, EVENT_SELECT]);
  });

  it('a draft Event is a 404 in the Event`s words', async () => {
    const { controller } = door();

    await expect(controller.list('draft-event', TOURNAMENT, req())).rejects.toEqual(
      eventUnknown('draft-event'),
    );
  });

  it('a draft Tournament is a 404 to the public, its teams never listed', async () => {
    const { controller } = door({ tournamentStatus: 'draft' });

    await expect(controller.list(EVENT, TOURNAMENT, req())).rejects.toEqual(
      tournamentUnknown(TOURNAMENT),
    );
    await expect(controller.page(EVENT, TOURNAMENT, 'lyon', req())).rejects.toEqual(
      tournamentUnknown(TOURNAMENT),
    );
  });

  it('a draft Tournament answers a member of the Event`s club (the login)', async () => {
    const { controller } = door({ tournamentStatus: 'draft' });

    const teams = await controller.list(EVENT, TOURNAMENT, req(MEMBER));
    const page = await controller.page(EVENT, TOURNAMENT, 'lyon', req(MEMBER));

    expect(teams.map((team) => team.name)).toEqual(['Lyon', 'Nice', 'Paris']);
    expect(page.team.name).toBe('Lyon');
    // The page says the draft, so its Share button stays off: a link to it opens for nobody else.
    expect(page.tournament).toEqual({ name: 'Team Open', status: 'draft' });
  });

  it('the page names its Tournament and its status, for the way back and for Share', async () => {
    const { controller } = door();

    const page = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(page.tournament).toEqual({ name: 'Team Open', status: 'running' });
  });

  it('an unknown Tournament and an unknown team are a 404 in the Tournament`s words', async () => {
    const { controller } = door();

    await expect(controller.list(EVENT, 'nope', req())).rejects.toEqual(tournamentUnknown('nope'));
    await expect(controller.page(EVENT, TOURNAMENT, 'nope', req())).rejects.toEqual(
      tournamentUnknown(TOURNAMENT),
    );
  });

  it('an individual Tournament has no team: the list is empty and a team page is a 404', async () => {
    const { controller } = door();

    await expect(controller.list(EVENT, SOLO, req())).resolves.toEqual([]);
    await expect(controller.page(EVENT, SOLO, 'lyon', req())).rejects.toEqual(
      tournamentUnknown(SOLO),
    );
  });

  it('a failed read of the Event is a fault, never a 404', async () => {
    quietFailedCalls();
    const { controller, db } = door();
    failCall(db.from, { table: 'events', verb: 'select' });

    await expect(controller.list(EVENT, TOURNAMENT, req())).rejects.toEqual(
      new OwnWordsError(lostOf('the read of events')),
    );
  });

  it('a failed read of the Tournament is a fault, never a 404', async () => {
    quietFailedCalls();
    const { controller, db } = door();
    failCall(db.from, { table: 'tournaments', verb: 'select' });

    await expect(controller.page(EVENT, TOURNAMENT, 'lyon', req())).rejects.toEqual(
      new OwnWordsError(lostOf('the read of tournaments')),
    );
  });
});

describe('the teams of a Tournament', () => {
  it('lists each team by name: its live members, Slots in order, the Reserves last', async () => {
    const { controller } = door();

    const [lyon, , paris] = await controller.list(EVENT, TOURNAMENT, req());

    expect(lyon).toEqual({
      sideId: LYON,
      name: 'Lyon',
      slug: 'lyon',
      colour: null,
      logoUrl: null,
      size: 3,
      captainName: 'Chloé Martin',
      // Zoé retired and the force-deleted member are not on the live roster.
      members: [
        { name: 'Anna Martin', position: 1, captain: false },
        { name: 'Ben Martin', position: 2, captain: false },
        { name: 'Chloé Martin', position: null, captain: true },
      ],
      outStatus: null,
    });
    expect(paris).toMatchObject({ sideId: PARIS, captainName: null, members: [] });
  });

  it('a failed read of the teams is a fault, never an empty list', async () => {
    quietFailedCalls();
    const { controller, db } = door();
    failCall(db.from, { table: 'teams', verb: 'select' });

    await expect(controller.list(EVENT, TOURNAMENT, req())).rejects.toEqual(
      new OwnWordsError(lostOf('the read of teams')),
    );
  });

  it('carries exactly the listed keys (call 18)', async () => {
    const { controller } = door();

    const [lyon] = await controller.list(EVENT, TOURNAMENT, req());

    expect(Object.keys(lyon!).sort()).toEqual(TEAM_KEYS);
    expect(Object.keys(lyon!.members[0]!).sort()).toEqual(['captain', 'name', 'position']);
  });
});

describe('a team`s page: its bouts', () => {
  it('reads its bouts in one read: red or blue, in the Tournament, voided out', async () => {
    const { controller, db } = door();

    await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    const bouts = selectsFor(db.from, 'matches');
    expect(bouts[0]).toBe(BOUT_SELECT);
    expect(filtersFor(db.from, 'matches', 'or')[0]).toEqual([
      `red_team_id.eq.${LYON},blue_team_id.eq.${LYON}`,
    ]);
    expect(filtersFor(db.from, 'matches', 'eq')[0]).toEqual([
      'phases.tournament_id',
      'tournament-1',
    ]);
    expect(filtersFor(db.from, 'matches', 'neq')).toEqual([['status', 'voided']]);
    expect(filtersFor(db.from, 'matches', 'order').slice(0, 2)).toEqual([
      ['scheduled_at', { ascending: true, nullsFirst: false }],
      ['id'],
    ]);
  });

  it('lists each bout from the team`s side, a bout where it is blue too', async () => {
    const { controller } = door();

    const { bouts } = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(bouts.map((bout) => bout.matchId)).toEqual([
      'bout-a',
      'bout-b',
      'bout-c',
      'bout-d',
      'bout-g',
    ]);
    expect(bouts[1]).toEqual({
      matchId: 'bout-b',
      roundCode: 'LSW-P1-M02',
      opponentName: 'Paris',
      opponentColour: 'blue',
      status: 'completed',
      outcome: 'win',
      ownScore: 1,
      opponentScore: 3,
      ownRoundsWon: 2,
      opponentRoundsWon: 1,
    });
    // A bracket side not known yet, and a bout not fought yet.
    expect(bouts[3]).toMatchObject({ opponentName: null, opponentColour: null, outcome: 'win' });
    expect(bouts[4]).toMatchObject({ status: 'scheduled', outcome: null });
  });

  it('a best-of bout carries the rounds won by each side, a bout of one round none', async () => {
    const { controller } = door();

    const { bouts } = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    // B, best of 3, Lyon blue: won 2-1 on rounds, its last round's board lost 1-3.
    expect(bouts[1]).toMatchObject({
      outcome: 'win',
      ownScore: 1,
      opponentScore: 3,
      ownRoundsWon: 2,
      opponentRoundsWon: 1,
    });
    // A, one round (its round-win columns hold 0-0 all the same).
    expect(bouts[0]).toMatchObject({ ownScore: 5, opponentScore: 1 });
    expect(bouts[0]).toMatchObject({ ownRoundsWon: null, opponentRoundsWon: null });
    // G, best of 3 and not fought yet: its rules make it a series, not its round-win counts.
    expect(bouts[4]).toMatchObject({ ownRoundsWon: 0, opponentRoundsWon: 0 });
  });

  it('reads a bout`s result from its winner: a forfeit won on the lower score is a win', async () => {
    const { controller } = door();

    const { bouts } = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(bouts[2]).toMatchObject({ ownScore: 0, opponentScore: 3, outcome: 'win' });
  });

  it('a failed read of the bouts is a fault, never an empty list', async () => {
    quietFailedCalls();
    const { controller, db } = door();
    failCall(db.from, { table: 'matches', verb: 'select', columns: BOUT_SELECT });

    await expect(controller.page(EVENT, TOURNAMENT, 'lyon', req())).rejects.toEqual(
      new OwnWordsError(lostOf('the read of matches')),
    );
  });
});

describe('a team`s page: who scored, over its bouts', () => {
  it('sums each person over the fought bouts, one best-of, on the person and not the number', async () => {
    const { controller } = door();

    const { scorers } = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(scorers).toEqual({
      rows: [
        // A: 3 scored, 1 taken; B: 2 in round 1 and 1 in round 3.
        {
          name: 'Anna Martin',
          position: 1,
          removed: false,
          fighterSlug: 'anna-martin',
          scored: 6,
          taken: 1,
        },
        // Ben on number 2 in A and Chloé (a Reserve) on number 2 in B stay two rows.
        { name: 'Ben Martin', position: 2, removed: false, fighterSlug: null, scored: 2, taken: 0 },
        {
          name: 'Chloé Martin',
          position: 2,
          removed: false,
          fighterSlug: null,
          scored: 1,
          taken: 2,
        },
      ],
      fromCards: 1,
      fromCorrections: 0,
      top: { scored: 6, names: ['Anna Martin'] },
    });
  });

  it('prices only the fought bouts of two teams, all at once: a bye and a bout to come are not', async () => {
    const { controller, pricedSheets } = door();
    await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(pricedSheets).toHaveBeenCalledTimes(1);
    expect(pricedSheets).toHaveBeenCalledWith(['bout-a', 'bout-b', 'bout-c']);
  });

  it('a team with no named member and no stamp has no table (ruling 723)', async () => {
    const { controller } = door();

    const { scorers } = await controller.page(EVENT, TOURNAMENT, 'paris', req());

    expect(scorers).toBeNull();
  });

  it('a team with no fought bout has no table, and no scorer runs', async () => {
    const { controller, pricedSheets } = door();

    const { scorers, bouts } = await controller.page(EVENT, TOURNAMENT, 'nice', req());

    expect(bouts.map((bout) => bout.matchId)).toEqual(['bout-f']);
    expect(scorers).toBeNull();
    expect(pricedSheets).not.toHaveBeenCalled();
  });
});

describe('a team`s page: the wire (call 18)', () => {
  it('carries exactly the listed keys at every level', async () => {
    const { controller } = door();

    const page = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(Object.keys(page).sort()).toEqual(['bouts', 'scorers', 'team', 'tournament']);
    expect(Object.keys(page.tournament).sort()).toEqual(['name', 'status']);
    expect(Object.keys(page.team).sort()).toEqual(TEAM_KEYS);
    // The page's members link to their fighter pages (A5); the list's do not.
    expect(Object.keys(page.team.members[0]!).sort()).toEqual([
      'captain',
      'fighterSlug',
      'name',
      'position',
    ]);
    expect(Object.keys(page.bouts[0]!).sort()).toEqual(
      [
        'matchId',
        'roundCode',
        'opponentName',
        'opponentColour',
        'status',
        'outcome',
        'ownScore',
        'opponentScore',
        'ownRoundsWon',
        'opponentRoundsWon',
      ].sort(),
    );
    expect(Object.keys(page.scorers!).sort().join()).toBe('fromCards,fromCorrections,rows,top');
    expect(Object.keys(page.scorers!.rows[0]!).sort()).toEqual(
      ['fighterSlug', 'name', 'position', 'removed', 'scored', 'taken'].sort(),
    );
  });
});
