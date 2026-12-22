/**
 * `draft_team_draw` (slice S9; rulings 1078, 1080.10) through the real owner of the draw: what it says before
 * the yes, and why there is no draw. What the draft holds is `organizer-ai-assistant.team-draw.test.ts`'s.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { TeamWorld } from '../../organizer-ai-assistant/team-drafts.fixtures';
import { readableTeamDraw } from '../../organizer-ai-assistant/team-draw-draft';
import { resetWorld } from './draft-tools.test-helper';
import { draftTeamDraw } from './team-draw-draft';
import { expectGate, teamTool } from './team-drafts.test-helper';

const { drafted, refused } = teamTool(draftTeamDraw, readableTeamDraw);

beforeEach(resetWorld);

const as = (name: string, club?: string) => ({ name, ...(club && { club }) });
const FOUR = [
  as('Zoé Lambert'),
  as('nils faure'),
  as('Jean Martin', 'Paris Escrime'),
  as('Jean Martin', 'Lyon AMHE'),
];
const RANDOM = { people: FOUR, order: 'random', language: 'en' } as const;
const RATED = { ...RANDOM, order: 'byRating' } as const;

describe('draft_team_draw', () => {
  it('at random: how many, of what size, who, and nothing of who is with whom', async () => {
    expect(await drafted(RANDOM, { referees: ['zoe'] })).toEqual({
      kind: 'draw_teams',
      tournament: 'Team Open',
      ...{ order: 'random', language: 'en', size: 3, teams: 1, leftOut: 1, rules: false },
      people: [
        { name: 'Jean Martin', club: 'Lyon AMHE', referee: false },
        { name: 'Jean Martin', club: 'Paris Escrime', referee: false },
        { name: 'Nils Faure', referee: false },
        { name: 'Zoé Lambert', referee: true },
      ],
    });
  });

  it('by rating: the teams too, who stays out, and how many have no rating', async () => {
    const over = { rated: { nils: 1700, zoe: 1600 }, tournament: { team_rules: [{ kind: 'x' }] } };
    expect(await drafted(RATED, over)).toMatchObject({
      // Rules that cannot be read are rules too.
      rules: true,
      byRating: {
        unrated: 2,
        teams: [
          [
            { name: 'Nils Faure' },
            { name: 'Zoé Lambert' },
            { name: 'Jean Martin', club: 'Lyon AMHE' },
          ],
        ],
        leftOut: [{ name: 'Jean Martin', club: 'Paris Escrime' }],
      },
    });
  });

  it('every problem of the names at once', async () => {
    const people = [as('Jean Martin'), as('Pol Martn'), as('Zoé Lambert'), as('lambert zoe')];
    expect(await refused({ ...RANDOM, people })).toBe(
      'Not on FAL 2026: Pol Martn. Add them first with draft_people, or correct the name. ' +
        'Several people of one name on FAL 2026: Jean Martin (Lyon AMHE or Paris Escrime). Say which ' +
        'one with `club`. In the list twice: Zoé Lambert. Name each person once.',
    );
  });
});

const REFUSED: [string, Partial<TeamWorld>, object, string][] = [
  [
    'everybody who is on a team already, by name, an out team too',
    { paris: { seats: ['lea', 'tom'], over: { out_status: 'withdrawn' } } },
    { people: [...FOUR, as('Paul Petit'), as('Tom Berger')] },
    'On a team already: Paul Petit is on Lyon A; Tom Berger is on Paris B (withdrawn, and its people ' +
      'still count as on it). Draw without them, or take them off their team first (draft_teams).',
  ],
  [
    'too few people for one team',
    {},
    { people: FOUR.slice(0, 2) },
    '2 people make no whole team of 3: name more people, or change the size of the teams first ' +
      '(draft_tournament_settings, `teamSize`).',
  ],
  [
    'a Tournament with no team size',
    { tournament: { team_default_size: null } },
    {},
    'This Tournament has no team size: ask how many seats a team has, and set it first ' +
      '(draft_tournament_settings, `teamSize`).',
  ],
  [
    'a team size its own rule does not take',
    { tournament: { team_rules: [{ kind: 'size', min: 4 }] } },
    {},
    'The team size of this Tournament is not one its size rule takes, so no team can be drawn: change ' +
      'the size first (draft_tournament_settings, `teamSize`), or the rule in MyClash.',
  ],
  [
    'Pools that are drawn',
    { drawn: true },
    {},
    'The Pools or the bracket of this Tournament are drawn, so its teams can no longer be drawn. ' +
      'draft_teams still makes a team by name.',
  ],
  [
    'more teams than the maximum',
    { tournament: { max_participants: 2 } },
    {},
    'This Tournament takes at most 2 teams and has 2: 1 more do not fit. Raise its maximum first ' +
      '(draft_tournament_settings), or draw fewer people.',
  ],
];

describe('a draw that cannot be drafted', () => {
  it.each(REFUSED)('%s', async (_, over, more, words) => {
    expect(await refused({ ...RANDOM, ...more }, over)).toBe(words);
  });

  it('by rating with no weapon, or no ratings read: the reason, and at random as a way out', async () => {
    expect(await refused(RATED, { tournament: { weapon: null } })).toBe(
      'This Tournament has no weapon that MyClash knows ratings of, so there is no order by rating: ask ' +
        'whether to draw at random, or give it a weapon first (draft_tournament_settings).',
    );
    // HEMA Ratings was never read on this server, and Nils has a number there.
    const people = { nils: { hema_ratings_id: 'h-nils' } };
    expect(await refused(RATED, { people })).toBe(
      'HEMA Ratings could not be read, so there is no order by rating now: ask whether to draw at ' +
        'random, or try again later.',
    );
  });

  it('at the gate as every draft of the teams', () => expectGate(refused, RANDOM));
});
