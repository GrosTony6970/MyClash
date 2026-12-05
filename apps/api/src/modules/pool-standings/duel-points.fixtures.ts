/**
 * Lyon (red) beats Paris (blue) in a bout of 3 duels: 5–2, 3–5, 5–4, so 2 duels to 1 and 13
 * points to 11 (slice 6 plan, calls 19, 24, 25). The rows as the database holds them, for the two
 * readers of a duel bout's points, the Pool standings and the team page: one fixture through both.
 */

const duel = (round: number, redScore: number, blueScore: number) => ({
  round,
  redScore,
  blueScore,
  winnerColor: redScore > blueScore ? 'red' : 'blue',
  endReason: 'time_limit',
});

/** A Tournament's (or a bout's copy of its) format: every phase fought in 3 duels. */
export const DUELS_FORMAT = {
  teamDuels: {
    pool: { count: 3, fightAll: true },
    bracket: { count: 3, fightAll: false },
    finals: { count: 3, fightAll: false },
  },
};

/** The three duels, as `rounds_json` holds them. */
export const FOUGHT = [duel(1, 5, 2), duel(2, 3, 5), duel(3, 5, 4)];

/** The bout completed by its third duel: the row holds duel 3's score, 5–4. */
export const LYON_PARIS = {
  id: 'm-duels',
  status: 'completed',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
  winner_registration_id: null,
  winner_team_id: 'team-lyon',
  end_reason: 'time_limit',
  red_score: 5,
  blue_score: 4,
  current_round: 3,
  rounds_json: FOUGHT,
  red_round_wins: 2,
  blue_round_wins: 1,
};

/**
 * The organiser then records an `admin_correction`, an explicit 0–10: the result moves to Paris
 * (the override's job), and the row reads 0–10.
 */
export const CORRECTED = {
  ...LYON_PARIS,
  red_score: 0,
  blue_score: 10,
  winner_team_id: 'team-paris',
  end_reason: 'override',
};

/**
 * The same correction recorded mid-duel: duels 1 and 2 closed 8–7, duel 3 running at 2–1. The
 * override writes its 0–10 into the row and leaves duel 3 open (`current_round` 3, not closed).
 */
export const CORRECTED_MID_DUEL = {
  ...CORRECTED,
  current_round: 3,
  rounds_json: FOUGHT.slice(0, 2),
  red_round_wins: 1,
  blue_round_wins: 1,
};

/** Its record: in `match_forfeits`, live, but not a forfeit (`FORFEIT_REASONS` leaves it out). */
export const CORRECTION = {
  id: 'f-correction',
  match_id: 'm-duels',
  forfeiting_registration_id: null,
  forfeiting_team_id: 'team-lyon',
  reason: 'admin_correction',
  score_policy: 'explicit',
  voided_at: null,
  replaced_at: null,
};
