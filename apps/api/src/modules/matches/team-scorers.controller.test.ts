import 'reflect-metadata';
import { BadRequestException, NotFoundException, ParseUUIDPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { ScoringService } from './scoring.service';
import { builtInResolver } from './built-in-resolver.fixtures';
import { TeamScorersController } from './team-scorers.controller';
import {
  ANNA,
  BEN,
  GONE,
  LINK_SELECT,
  LINK_TABLES,
  LYON,
  PARIS,
  SLOTS,
  TEAMS,
  ZOE,
  onPiste,
  teamBout,
} from './team-scorers.fixtures';

/**
 * `GET matches/:id/team-scorers` (slice 4 plan, call 15): who may read it, and which bouts have
 * an answer. The visibility check, the scorer and the names run for real over seeded tables.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const MEMBER = 'a0000000-0000-4000-8000-000000000001';
const req = (user?: string) =>
  ({
    headers: {},
    cookies: {},
    identity: user ? { kind: 'claimed', userId: user, email: null } : { kind: 'anonymous' },
    staffSession: null,
  }) as never;

/** A bout's Tournament and Event, as the visibility read embeds them. */
const competition = (tournament: string, event: string) => ({
  phases: {
    type: 'pool',
    tournaments: {
      status: tournament,
      events: { id: 'event-1', status: event, organization_id: 'org-a', event_kind: null },
    },
  },
});

const PUBLIC = competition('running', 'published');
const bout = (id: string, over: Record<string, unknown> = {}) =>
  teamBout({ id, ...PUBLIC, ...over });

/**
 * A hit for each kind of member (slice 4 plan, A5): Anna (a public profile), Ben (no Global
 * Person), Zoé (left the team; her only other entry is in a draft Tournament), and a
 * force-deleted member.
 */
const EVERY_MEMBER = (
  [
    [ANNA, 1],
    [BEN, 2],
    [ZOE, 3],
    [GONE, 3],
  ] as const
).map(([member, position], index) => ({
  ...onPiste(index + 1, 'red', 1, [member, position]),
  id: `every member: e${index + 1}`,
  match_id: 'every member',
}));

function door() {
  const db = mockSupabase({
    matches: {
      rows: [
        bout('team bout'),
        bout('in a draft Event', competition('running', 'draft')),
        bout('individual', {
          red_registration_id: 'red',
          blue_registration_id: 'blue',
          red_team_id: null,
          blue_team_id: null,
          red_team: null,
          blue_team: null,
        }),
        bout('a side not known yet', { blue_team_id: null, blue_team: null }),
        bout('every member'),
      ],
    },
    exchanges: {
      rows: [
        ...['team bout', 'in a draft Event'].map((match) => ({
          ...onPiste(1, 'red', 3, [ANNA, 1]),
          id: `${match}: e1`,
          match_id: match,
        })),
        ...EVERY_MEMBER,
      ],
    },
    match_score_corrections: { rows: [] },
    match_penalties: { rows: [] },
    teams: { rows: TEAMS },
    team_slots: { rows: SLOTS },
    ...LINK_TABLES,
    organization_members: {
      rows: [{ organization_id: 'org-a', user_id: MEMBER, role: 'read_only' }],
    },
  });
  const scoring = new ScoringService(db as never, builtInResolver(), {} as never);
  const pricedSheets = vi.spyOn(scoring, 'pricedSheets');
  const controller = new TeamScorersController(
    scoring,
    { service: db.service } as never,
    new OrganizationsService({ service: db.service } as never),
  );
  return { db, controller, pricedSheets };
}

const NOT_FOUND = new NotFoundException('Match not found');

/** The route's read of the bout (a duel list needs its rules, phase and seats): pinned whole. */
const BOUT_SELECT =
  'red_team_id, blue_team_id, match_number_label, phases(type), red_team:teams!matches_red_team_id_fkey(size), blue_team:teams!matches_blue_team_id_fkey(size), match_rules(ruleset_code, ruleset_version, ruleset_config, scoring_config_json)';

describe('GET matches/:id/team-scorers', () => {
  it('takes its id through ParseUUIDPipe: a malformed id is a 400', async () => {
    const args = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      TeamScorersController,
      'teamScorers',
    ) as Record<string, { pipes: unknown[] }>;
    expect(Object.values(args).some((arg) => arg.pipes.includes(ParseUUIDPipe))).toBe(true);
    await expect(
      new ParseUUIDPipe().transform('not-a-uuid', { type: 'param', data: 'id' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers a public team bout to anyone, signed out included', async () => {
    const { controller, db } = door();

    const answer = await controller.teamScorers('team bout', req());

    expect(answer.red?.rows.map((row) => [row.name, row.scored])).toEqual([['Anna Martin', 3]]);
    expect(answer.blue).toBeNull();
    expect(selectsFor(db.from, 'matches')).toContain(BOUT_SELECT);
    expect(filtersFor(db.from, 'matches', 'eq')).toContainEqual(['id', 'team bout']);
  });

  it('answers a hidden bout as an unknown one, in the TV`s words', async () => {
    const { controller, pricedSheets } = door();

    await expect(controller.teamScorers('in a draft Event', req())).rejects.toEqual(NOT_FOUND);
    expect(pricedSheets).not.toHaveBeenCalled();
  });

  it('answers a hidden bout to a member of its club', async () => {
    const { controller } = door();

    const answer = await controller.teamScorers('in a draft Event', req(MEMBER));

    expect(answer.red?.rows).toHaveLength(1);
  });

  it('an unknown bout is not found', async () => {
    const { controller } = door();

    await expect(controller.teamScorers('unknown', req())).rejects.toEqual(NOT_FOUND);
  });

  it('a bout gone between the two reads is not found, never an empty answer', async () => {
    const { controller, pricedSheets } = door();
    pricedSheets.mockResolvedValueOnce([]);

    await expect(controller.teamScorers('team bout', req())).rejects.toEqual(NOT_FOUND);
  });

  it.each(['individual', 'a side not known yet'])(
    'a bout that is not two teams (%s) is not found, and no scorer runs',
    async (id) => {
      const { controller, pricedSheets } = door();

      await expect(controller.teamScorers(id, req())).rejects.toEqual(NOT_FOUND);
      expect(pricedSheets).not.toHaveBeenCalled();
    },
  );

  it('a failed read of the bout`s teams is a fault', async () => {
    quietFailedCalls();
    const { controller, db } = door();
    failCall(db.from, { table: 'matches', verb: 'select', columns: BOUT_SELECT });

    await expect(controller.teamScorers('team bout', req())).rejects.toEqual(
      new OwnWordsError(lostOf('the read of matches')),
    );
  });

  it('links a row to its member`s public page only: none for no Global Person, a draft-only entry, a force delete', async () => {
    const { controller, db } = door();

    const answer = await controller.teamScorers('every member', req());

    // No 5xx: a member with no Global Person, and a force-deleted one, are never asked about.
    expect(answer.red?.rows.map((row) => [row.name, row.removed, row.fighterSlug])).toEqual([
      ['Anna Martin', false, 'anna-martin'],
      ['Ben Martin', false, null],
      ['Zoé Martin', false, null],
      [null, true, null],
    ]);
    expect(selectsFor(db.from, 'team_slots')).toContain(LINK_SELECT);
    expect(filtersFor(db.from, 'team_slots', 'in')).toContainEqual(['id', [ANNA, BEN, ZOE, GONE]]);
  });

  it('carries no team id', async () => {
    const { controller } = door();

    const answer = await controller.teamScorers('team bout', req());

    expect(JSON.stringify(answer)).not.toContain(LYON);
    expect(JSON.stringify(answer)).not.toContain(PARIS);
  });
});
