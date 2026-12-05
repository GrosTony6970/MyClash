import type { BoutDuel } from '@myclash/types/public-team';
import { duelRules } from './scoring.service.duels.fixtures';

/**
 * One series of duels (slice 6 plan, call 23), read by "who scored" (`team-scorers.duels.test.ts`)
 * and by the TV payload (`staff.service.display-duels.test.ts`): both answer with `duelListOf`
 * over the same rows. Lyon (red) meets Paris (blue) in a Pool bout of 4 duels, every duel fought:
 * Anna 5–2 Xavier, Ben 3–5 Yann, Chloé 5–4 Zoé closed, duel 4 running (the board, not the list).
 * Imported by tests and nothing else.
 */

export const LYON = 'team-lyon';
export const PARIS = 'team-paris';

/** The bout's copy of its rules: 4 duels in a Pool, every one fought; 4 in the bracket, stopped. */
export const DUEL_RULES = duelRules({
  pool: { count: 4, fightAll: true },
  bracket: { count: 4, fightAll: false },
});

type Closed = {
  round: number;
  redScore: number;
  blueScore: number;
  winnerColor: 'red' | 'blue' | null;
  endReason: string;
};
const closed = (round: number, redScore: number, blueScore: number, endReason = 'time_limit') =>
  ({
    round,
    redScore,
    blueScore,
    winnerColor: redScore > blueScore ? 'red' : 'blue',
    endReason,
  }) satisfies Closed;

/** The closed duels, as `rounds_json` holds them. */
export const DUEL_ROUNDS: Closed[] = [closed(1, 5, 2), closed(2, 3, 5), closed(3, 5, 4)];

/** The bout's row columns of the series: duel 4 running, 1–1 on its board. */
export const RUNNING_IN_DUEL_4 = {
  status: 'running',
  winner_registration_id: null,
  winner_team_id: null,
  end_reason: null,
  current_round: 4,
  rounds_json: DUEL_ROUNDS,
  red_round_wins: 2,
  blue_round_wins: 1,
  red_score: 1,
  blue_score: 1,
};

let turn = 0;
/** A pick of `duel` as the line-up door stores it, with its member's row and Person embedded. */
export const duelPick = (
  matchId: string,
  teamId: string,
  duel: number,
  position: number,
  given: string | null,
) => ({
  match_id: matchId,
  team_id: teamId,
  turn: ++turn,
  position,
  team_slot_id: given === null ? null : `slot-${given.toLowerCase()}`,
  occurred_at: `2026-12-05T10:${String(turn).padStart(2, '0')}:00.000Z`,
  voided: false,
  duel,
  team_slots:
    given === null
      ? null
      : {
          person_id: `person-${given.toLowerCase()}`,
          persons: { given_name: given, family_name: teamId === LYON ? 'Martin' : 'Dupont' },
        },
});

/** Each team's pick of duels 1 to 3 (duel 4 is fought by whoever its tablet asked: no pick yet). */
export const duelPicks = (matchId: string) => [
  duelPick(matchId, LYON, 1, 1, 'Anna'),
  duelPick(matchId, PARIS, 1, 1, 'Xavier'),
  duelPick(matchId, LYON, 2, 2, 'Ben'),
  duelPick(matchId, PARIS, 2, 2, 'Yann'),
  duelPick(matchId, LYON, 3, 3, 'Chloé'),
  duelPick(matchId, PARIS, 3, 3, 'Zoé'),
];

const side = (name: string, position: number) => ({ name, position, removed: false });
const entry = (duel: number, red: string, blue: string, [redScore, blueScore]: number[]) => ({
  duel,
  red: side(`${red} Martin`, duel),
  blue: side(`${blue} Dupont`, duel),
  redScore: redScore!,
  blueScore: blueScore!,
  winner: redScore! > blueScore! ? ('red' as const) : ('blue' as const),
  lost: null,
  extra: false,
});

/** What both readers list: the three closed duels, never the running one. */
export const DUEL_LIST: BoutDuel[] = [
  entry(1, 'Anna', 'Xavier', [5, 2]),
  entry(2, 'Ben', 'Yann', [3, 5]),
  entry(3, 'Chloé', 'Zoé', [5, 4]),
];
