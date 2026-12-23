/**
 * `draft_team_out` and `draft_team_back` (slice S9; rulings 1076, 1080.11) through the real owner of a team's
 * status: what they say before the yes, the word that is never picked, and why there is no draft.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseRow } from '../../../common/testing/supabase-chain';
import { readableTeamOut } from '../../organizer-ai-assistant/team-out-action';
import {
  boutOf,
  BRACKET_PHASE,
  forfeitOf,
  LYON_A,
  NICE,
  PARIS_B,
  teamOf,
} from '../../organizer-ai-assistant/team-drafts.fixtures';
import { resetWorld } from './draft-tools.test-helper';
import { draftTeamBack, draftTeamOut } from './team-out-drafts';
import { expectGate, teamTool } from './team-drafts.test-helper';

const out = teamTool(draftTeamOut, readableTeamOut);
const back = teamTool(draftTeamBack, readableTeamOut);

beforeEach(resetWorld);

const inBracket = (id: string, over: SupabaseRow = {}) =>
  boutOf(id, LYON_A, PARIS_B, { phase_id: BRACKET_PHASE, ...over });
const WITHDRAWN = { out_status: 'withdrawn', out_since: '2026-12-10T09:45:00.000Z' };
const lyonOut = { seats: ['marc'] as ['marc'], over: WITHDRAWN };

describe('draft_team_out', () => {
  it('says the word, the Pool Matches it forfeits, and the ones of the bracket that stay', async () => {
    const matches = [
      boutOf('m-1', LYON_A, PARIS_B),
      boutOf('m-2', NICE, LYON_A),
      boutOf('m-3', NICE, PARIS_B),
      inBracket('b-1'),
    ];
    const ask = { team: 'lyon a', status: 'disqualified' } as const;
    expect(await out.drafted(ask, { matches, teams: [teamOf(NICE, 'Nice')] })).toEqual({
      kind: 'set_team_out',
      tournament: 'Team Open',
      team: 'Lyon A',
      from: null,
      to: 'disqualified',
      out: { forfeits: 2, bracketLeft: 1 },
      ends: null,
      fillsAgain: false,
    });
  });

  it('says that the last forfeit fills the bracket, only when it is so', async () => {
    const matches = [boutOf('m-1', LYON_A, PARIS_B)];
    const ask = { team: 'Lyon A', status: 'withdrawn' } as const;
    expect(await out.drafted(ask, { matches })).toMatchObject({
      ends: 'bracket',
      fillsAgain: false,
    });
  });

  it('says that a bracket that holds teams already is filled again', async () => {
    const world = { matches: [boutOf('m-1', LYON_A, PARIS_B)], bracketFilled: true };
    expect(await out.drafted({ team: 'Lyon A', status: 'withdrawn' }, world)).toMatchObject({
      ...{ ends: 'bracket', fillsAgain: true },
    });
  });

  it('asks for the word when it was not said', async () => {
    expect(await out.refused({ team: 'Lyon A' })).toBe(
      'Is Lyon A withdrawn or disqualified? Ask the person, then call again with `status`. A team is ' +
        'shown with that word: never choose it for them.',
    );
  });

  it('a team that is out already: says so, and how it takes the other word', async () => {
    const world = { lyon: lyonOut };
    for (const status of [undefined, 'withdrawn'] as const) {
      expect(await out.refused({ team: 'Lyon A', status }, world)).toBe(
        'Lyon A is out already: withdrawn.',
      );
    }
    expect(await out.refused({ team: 'Lyon A', status: 'disqualified' }, world)).toBe(
      'Lyon A is out as withdrawn. To give it the other word, bring it back first (draft_team_back) ' +
        'and, after that yes, take it out again.',
    );
  });

  it('refuses while a Match of the team runs, or when the forfeit rules cannot be read', async () => {
    const ask = { team: 'Lyon A', status: 'withdrawn' } as const;
    const matches = [boutOf('m-1', LYON_A, PARIS_B, { status: 'paused' })];
    expect(await out.refused(ask, { matches })).toBe(
      'A Match of Lyon A is running: end it or forfeit it first, then ask again.',
    );
    expect(await out.refused(ask, { forfeitRules: { broken: true } })).toBe(
      'The forfeit rules of this Tournament cannot be read, so no team is taken out or brought back: ' +
        'fix its penalty ruleset in MyClash first.',
    );
  });

  it('refuses at the gate as every draft of the teams', () =>
    expectGate(out.refused, { team: 'Lyon A', status: 'withdrawn' as const }));
});

describe('draft_team_back', () => {
  /** Lyon A and Nice are out. Lyon A forfeited to Paris B and to Nice, and a Match that was fought since. */
  const world = {
    lyon: lyonOut,
    teams: [teamOf(NICE, 'Nice', WITHDRAWN)],
    matches: [
      boutOf('m-paris', LYON_A, PARIS_B, { status: 'completed', winner_team_id: PARIS_B }),
      boutOf('m-nice', LYON_A, NICE, { status: 'completed', winner_team_id: NICE }),
      boutOf('m-again', LYON_A, PARIS_B, { status: 'running' }),
    ],
    forfeits: [
      forfeitOf('m-paris', LYON_A, PARIS_B),
      forfeitOf('m-nice', LYON_A, NICE),
      forfeitOf('m-again', LYON_A, PARIS_B),
    ],
  };

  it('says what comes back, what is forfeited again at once, and what puts nothing back', async () => {
    const more = { bracketFilled: true, tournament: { max_participants: 4 } };
    expect(await back.drafted({ team: 'Lyon A' }, { ...world, ...more })).toEqual({
      kind: 'set_team_out',
      tournament: 'Team Open',
      team: 'Lyon A',
      from: 'withdrawn',
      to: null,
      back: {
        ...{ broughtBack: 3, forfeitedAgain: 1, putNothingBack: 1 },
        bracketStays: 'withoutTeam',
        // Paris B is in, and Lyon A again.
        place: { teamsIn: 2, cap: 4 },
      },
      ends: null,
      fillsAgain: false,
    });
  });

  it('says that the team still has its seat, in a bracket that stays and names it', async () => {
    const seated = { ...world, bracketFilled: LYON_A };
    expect(await back.drafted({ team: 'Lyon A' }, seated)).toMatchObject({
      back: { bracketStays: 'withTeam' },
    });
  });

  it('says that the bracket is filled again, and never that it stays too', async () => {
    const [toNice, nicesForfeit] = [world.matches[1]!, world.forfeits[1]!];
    const last = { ...world, matches: [toNice], forfeits: [nicesForfeit], bracketFilled: true };
    expect(await back.drafted({ team: 'Lyon A' }, last)).toMatchObject({
      back: { broughtBack: 1, forfeitedAgain: 1, bracketStays: null },
      ...{ ends: 'bracket', fillsAgain: true },
    });
  });

  it('refuses a team that is in, and one there is no place for', async () => {
    expect(await back.refused({ team: 'Paris B' }, world)).toBe('Paris B is not out.');
    const full = { ...world, tournament: { max_participants: 1 } };
    expect(await back.refused({ team: 'Lyon A' }, full)).toBe(
      'There is no place for Lyon A: this Tournament takes at most 1 teams and has 1 in. Raise its ' +
        'maximum first (draft_tournament_settings), or take another team out.',
    );
  });

  it('refuses at the gate as every draft of the teams', () =>
    expectGate(back.refused, { team: 'Lyon A' }));
});
