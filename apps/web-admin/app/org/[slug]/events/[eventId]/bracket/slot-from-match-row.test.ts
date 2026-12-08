import { describe, expect, it } from 'vitest';
import type { BracketSlotData } from '@myclash/ui';
import { slotFromMatchRow } from './slot-from-match-row';

const LIVE: BracketSlotData = {
  id: 'slot-1',
  round: 2,
  position: 1,
  redFighterName: 'Anna',
  blueFighterName: 'Eve',
  redSideId: 'reg-anna',
  blueSideId: 'reg-eve',
  red: null,
  blue: null,
  redScore: 3,
  blueScore: 1,
  winnerSideId: null,
  status: 'running',
  matchId: 'match-1',
};

describe('slotFromMatchRow', () => {
  it('takes the winner a bout stores when it finishes, with its score and status', () => {
    const done = slotFromMatchRow(LIVE, {
      id: 'match-1',
      bracket_slot_id: 'slot-1',
      red_score: 5,
      blue_score: 1,
      status: 'completed',
      winner_registration_id: 'reg-anna',
    });
    expect(done).toMatchObject({
      redScore: 5,
      blueScore: 1,
      status: 'completed',
      winnerSideId: 'reg-anna',
    });
  });

  it("takes a team bout's winner from its team column", () => {
    const done = slotFromMatchRow(
      { ...LIVE, redSideId: 'team-a', blueSideId: 'team-b' },
      {
        id: 'match-1',
        status: 'completed',
        winner_registration_id: null,
        winner_team_id: 'team-b',
      },
    );
    expect(done.winnerSideId).toBe('team-b');
  });

  it('clears the winner of a bout put back in play', () => {
    const reopened = slotFromMatchRow(
      { ...LIVE, status: 'completed', winnerSideId: 'reg-anna' },
      { id: 'match-1', status: 'paused', winner_registration_id: null, winner_team_id: null },
    );
    expect(reopened.winnerSideId).toBeNull();
  });

  it("refreshes a duel bout's duels won and keeps its duel flag (B10c, correction 17)", () => {
    // Lyon leads 1–0 in duels; duel 2 ends for Lyon, and the row's score is the open duel's 0–0.
    const duelSlot = { ...LIVE, redRoundWins: 1, blueRoundWins: 0, duels: true };
    const moved = slotFromMatchRow(duelSlot, {
      id: 'match-1',
      red_score: 0,
      blue_score: 0,
      red_round_wins: 2,
      blue_round_wins: 0,
      status: 'running',
    });
    expect(moved).toMatchObject({ redRoundWins: 2, blueRoundWins: 0, duels: true });
  });

  it('keeps what a change does not carry', () => {
    const kept = slotFromMatchRow({ ...LIVE, winnerSideId: 'reg-eve' }, { id: 'match-1' });
    expect(kept).toMatchObject({ redScore: 3, status: 'running', winnerSideId: 'reg-eve' });
  });
});
