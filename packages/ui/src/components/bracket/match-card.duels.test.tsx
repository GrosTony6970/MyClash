// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import type { BracketSideWire } from '@myclash/types/bracket-side';
import { describe, expect, it } from 'vitest';

import { MatchCard } from './MatchCard';
import type { BracketSlotData } from './types';

/**
 * A bracket card prints a duel bout's duels won (slice 6 plan, call 37; B10c): Lyon Blades beat
 * Paris Rapiers 2 duels to 1, the last duel 3–5. The card is a list, not a live surface, so it
 * never prints the last duel's points. An individual best-of keeps its last round's points (the
 * anti-goal), and a slot with no bout yet keeps its dash.
 */
const team = (teamId: string, name: string): BracketSideWire => ({
  sideId: teamId,
  kind: 'team',
  registrationId: null,
  teamId,
  name,
  clubAbbrev: null,
  colour: 'teal',
});

const DUEL_BOUT: BracketSlotData = {
  id: 'slot-final',
  round: 1,
  position: 0,
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Paris Rapiers',
  redScore: 3,
  blueScore: 5,
  redRoundWins: 2,
  blueRoundWins: 1,
  duels: true,
  status: 'completed',
  matchId: 'match-final',
  redSideId: 'team-lyon',
  blueSideId: 'team-paris',
  winnerSideId: 'team-lyon',
  red: team('team-lyon', 'Lyon Blades'),
  blue: team('team-paris', 'Paris Rapiers'),
};

const say = (key: string) => key;

/** The two score chips of the card, red then blue. */
function scores(slot: BracketSlotData): string[] {
  document.body.innerHTML = renderToStaticMarkup(
    <MatchCard t={say} slot={slot} redColor="red" blueColor="blue" />,
  );
  return [...document.body.querySelectorAll('span.font-mono')].map((s) => s.textContent ?? '');
}

describe('a bracket card of a duel bout', () => {
  it('prints the duels won, never the last duel', () => {
    expect(scores(DUEL_BOUT)).toEqual(['2', '1']);
  });

  it('an individual best-of keeps its last round (the anti-goal)', () => {
    const bestOf = { ...DUEL_BOUT, duels: false, redRoundWins: 2, blueRoundWins: 1 };
    expect(scores(bestOf)).toEqual(['3', '5']);
  });

  it('a payload of before 6b (no flag) prints its scores', () => {
    const { duels: _flag, redRoundWins: _r, blueRoundWins: _b, ...old } = DUEL_BOUT;
    expect(scores(old)).toEqual(['3', '5']);
  });

  it('a slot with no bout yet keeps its dash', () => {
    const empty = { ...DUEL_BOUT, redScore: null, blueScore: null, duels: false, matchId: null };
    expect(scores({ ...empty, status: 'scheduled' })).toEqual(['-', '-']);
  });
});
