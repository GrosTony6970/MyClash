/**
 * A relay of Lyon against Paris, for "Who starts?" (slice 2b, call 7). Lyon: Anna in seat 1, Ben
 * in seat 2, seat 3 empty, Chloé a Reserve. Paris: Marc in seat 1.
 */
import type { BoutTeam, LineupRow } from '@myclash/types/lineups';
import type { MatchInfo } from '../components/MatchView';
import type { AskOpens } from './fighter-picker-taps';

export const LYON_TEAM: BoutTeam = {
  size: 3,
  members: [
    { teamSlotId: 'slot-anna', position: 1, name: 'Anna' },
    { teamSlotId: 'slot-ben', position: 2, name: 'Ben' },
    { teamSlotId: 'slot-chloe', position: null, name: 'Chloé' },
  ],
};

export const PARIS_TEAM: BoutTeam = {
  size: 3,
  members: [{ teamSlotId: 'slot-marc', position: 1, name: 'Marc' }],
};

export const TEAM_BOUT: MatchInfo = {
  id: 'm1',
  matchNumberLabel: 'P1',
  status: 'ready',
  redRegistrationId: null,
  blueRegistrationId: null,
  redTeamId: 'team-lyon',
  blueTeamId: 'team-paris',
  redTeam: LYON_TEAM,
  blueTeam: PARIS_TEAM,
  redScore: 0,
  blueScore: 0,
  redFighterName: 'Lyon',
  blueFighterName: 'Paris',
  eventOver: false,
};

/**
 * `askThen`'s openers for a tap whose bout is not blind and holds no pair (slice 5, Call 21): the
 * question only; the blind entry and a Start from a pair fail the test if they open.
 */
export const questionOnly = (question: AskOpens['question']): AskOpens => ({
  question,
  orders: () => {
    throw new Error('the blind entry opened');
  },
  pair: () => Promise.reject(new Error('a Start from a declared pair')),
});

export const START = { kind: 'start' } as const;
export const ROUND_2 = { kind: 'round', round: 2 } as const;

/** A row of the line-up list: Lyon's turn 1, Anna as number 1, unless `over` says otherwise. */
export const lineupRow = (over: Partial<LineupRow> = {}): LineupRow => ({
  id: 'lu-1',
  teamId: 'team-lyon',
  turn: 1,
  position: 1,
  teamSlotId: 'slot-anna',
  name: 'Anna',
  removed: false,
  occurredAt: '2026-12-02T10:00:00.000Z',
  recordedAt: '2026-12-02T10:00:00.000Z',
  voided: false,
  ...over,
});
