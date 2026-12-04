import { describe, expect, it } from 'vitest';
import { cardPoints } from './card-points';

/**
 * What the cards give each side of a bout: the one owner the score and "who scored" both read.
 *
 * Anna (red) and Ben (blue) fight a single bout; a card names one of them by Registration. The
 * Lions (red) and the Bears (blue) fight a team bout; a card there names the team itself, and a
 * team bout leaves both Registration columns null (ADR-022).
 */
const SINGLE = { redSideId: 'reg-anna', blueSideId: 'reg-ben' };
const TEAMS = { redSideId: 'team-lions', blueSideId: 'team-bears' };

describe('cardPoints', () => {
  it('places a card on a team side by its team column', () => {
    const cards = [{ score_delta: -1, registration_id: null, team_id: 'team-bears' }];
    expect(cardPoints(TEAMS, cards)).toEqual({ red: 0, blue: -1 });
  });

  it('places a card on a Fighter by her Registration column', () => {
    const cards = [{ score_delta: -1, registration_id: 'reg-anna', team_id: null }];
    expect(cardPoints(SINGLE, cards)).toEqual({ red: -1, blue: 0 });
  });

  it('adds up every card of a side, and a card with no delta adds nothing', () => {
    const cards = [
      { score_delta: -1, registration_id: 'reg-ben', team_id: null },
      { score_delta: -2, registration_id: 'reg-ben', team_id: null },
      { score_delta: null, registration_id: 'reg-anna', team_id: null },
    ];
    expect(cardPoints(SINGLE, cards)).toEqual({ red: 0, blue: -3 });
  });

  it('gives nothing for a card that names no side of the bout', () => {
    const cards = [{ score_delta: -1, registration_id: 'reg-chloe', team_id: null }];
    expect(cardPoints(SINGLE, cards)).toEqual({ red: 0, blue: 0 });
  });

  it('counts every card it is given: leaving out a voided card is the caller’s read', () => {
    const cards = [{ score_delta: -1, registration_id: null, team_id: 'team-lions', voided: true }];
    expect(cardPoints(TEAMS, cards)).toEqual({ red: -1, blue: 0 });
  });
});
