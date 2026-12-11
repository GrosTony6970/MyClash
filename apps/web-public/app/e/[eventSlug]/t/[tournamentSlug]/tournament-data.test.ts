import { describe, expect, it } from 'vitest';
import type { BracketSideWire } from '@myclash/types/bracket-side';
import { derivePodium, type BracketSlot } from './tournament-data';

/**
 * A completed bout the red fighter won on points, with the winner the server stores: the podium
 * reads the stored winner, never the score. Positions start at 1, as generated.
 */
function bout(round: number, position: number, red: string, blue: string): BracketSlot {
  return {
    id: `r${round}-p${position}`,
    round,
    position,
    redFighterName: red,
    blueFighterName: blue,
    redClubAbbrev: null,
    blueClubAbbrev: null,
    redScore: 5,
    blueScore: 2,
    winnerRegistrationId: `reg-${red}`,
    redSideId: `reg-${red}`,
    blueSideId: `reg-${blue}`,
    winnerSideId: `reg-${red}`,
    red: fighter(`reg-${red}`, red),
    blue: fighter(`reg-${blue}`, blue),
    status: 'completed',
    matchId: null,
    redRegistrationId: `reg-${red}`,
    blueRegistrationId: `reg-${blue}`,
    source_a_ref: null,
    source_b_ref: null,
    liceName: null,
    referees: [],
    // The board of a bout with no duels, as the API sends it (`listBoardOf`).
    redRoundWins: 0,
    blueRoundWins: 0,
    duels: false,
    currentRound: 1,
    duelCount: null,
  };
}

/**
 * Anna (red) leads the final 5 to 2. Bea (blue) is behind on points, but Anna forfeits with an
 * injury and the score stands, so the record names Bea the winner. The public podium crowns Bea.
 * The podium once passed the whole slot to the winner helper; when the helper's keys were renamed
 * to side names, that call still compiled, found no recorded winner, and crowned the higher score.
 */
const fighter = (registrationId: string, name: string): BracketSideWire => ({
  sideId: registrationId,
  kind: 'individual',
  registrationId,
  teamId: null,
  name,
  clubAbbrev: null,
  colour: null,
});

const final: BracketSlot = {
  id: 'slot-final',
  round: 1,
  position: 1,
  redFighterName: 'Anna',
  blueFighterName: 'Bea',
  redClubAbbrev: null,
  blueClubAbbrev: null,
  redScore: 5,
  blueScore: 2,
  winnerRegistrationId: 'reg-bea',
  redSideId: 'reg-anna',
  blueSideId: 'reg-bea',
  winnerSideId: 'reg-bea',
  red: fighter('reg-anna', 'Anna'),
  blue: fighter('reg-bea', 'Bea'),
  status: 'completed',
  matchId: 'match-final',
  redRegistrationId: 'reg-anna',
  blueRegistrationId: 'reg-bea',
  source_a_ref: null,
  source_b_ref: null,
  liceName: null,
  referees: [],
  // The board of a bout with no duels, as the API sends it (`listBoardOf`).
  redRoundWins: 0,
  blueRoundWins: 0,
  duels: false,
  currentRound: 1,
  duelCount: null,
};

describe('derivePodium', () => {
  it('reads a single-elimination podium from the Final and the bronze match', () => {
    const slots = [
      bout(1, 1, 'Anna', 'Cleo'),
      bout(1, 2, 'Eve', 'Gus'),
      bout(2, 1, 'Anna', 'Eve'),
      bout(2, 2, 'Cleo', 'Gus'),
    ];

    expect(derivePodium(slots, { phaseType: 'single_elim' })).toEqual({
      gold: { fighterName: 'Anna', colour: null, sideId: 'reg-Anna' },
      silver: { fighterName: 'Eve', colour: null, sideId: 'reg-Eve' },
      bronze: { fighterName: 'Cleo', colour: null, sideId: 'reg-Cleo' },
      fourth: { fighterName: 'Gus', colour: null, sideId: 'reg-Gus' },
    });
  });

  it('crowns the forfeit winner of a final won on the lower score', () => {
    const podium = derivePodium([final]);

    expect(podium?.gold).toEqual({ fighterName: 'Bea', colour: null, sideId: 'reg-bea' });
    expect(podium?.silver).toEqual({ fighterName: 'Anna', colour: null, sideId: 'reg-anna' });
  });
});
