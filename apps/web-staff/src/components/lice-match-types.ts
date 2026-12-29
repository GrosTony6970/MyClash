import type { TournamentScoringConfig } from '@myclash/types';

/**
 * Wire shape of `GET /api/v1/staff/lices/:liceId/matches`.
 *
 * Mirrors `apps/api/src/modules/staff/lice-matches.ts`. Hand-maintained: the
 * generated OpenAPI client carries the path but no response schema, because the
 * Nest route returns a plain object rather than a DTO class.
 */
/** One officiating referee, with the role's own catalogue colour. */
export interface LiceMatchReferee {
  name: string;
  /** Raw `referee_skills.id`; null on legacy assignments. */
  role: string | null;
  /** `referee_skills.name` — DATA, never an i18n key. */
  roleLabel: string | null;
  /** `referee_skills.color` design token (`'orange'`…), not a hex value. */
  roleColor: string;
}

export interface LiceMatch {
  id: string;
  /** `scheduled` | `running` | `paused` | `completed`. */
  status: string;
  poolId: string | null;
  scheduledAt: string | null;
  matchNumberLabel: string | null;
  roundCode: string | null;
  redFighterName: string | null;
  blueFighterName: string | null;
  /** A team side's colour chip (a colour token, call 6); null on a Fighter's side. */
  redColour: string | null;
  blueColour: string | null;
  redScore: number;
  blueScore: number;
  /**
   * The board fields of a bout (`ListBoard`, slice 6, B10b): the card prints `liveBoardOf`, a
   * running duel bout's points with the duel pill. Optional: a list the tablet kept from before 6b
   * holds none, and its card prints the scores.
   */
  redRoundWins?: number;
  blueRoundWins?: number;
  duels?: boolean;
  currentRound?: number;
  duelCount?: number | null;
  tournamentId: string | null;
  tournamentName: string | null;
  /** Tournament weapon — `BracketView` builds a card's round code from it, or from the name. */
  weapon: string | null;
  /** `pool` | `single_elim` | `double_elim` | `swiss`. */
  phaseType: string | null;
  scoringConfig: TournamentScoringConfig | null;
  referees: LiceMatchReferee[];
}

export interface LiceMatchesPayload {
  liceId: string;
  /** Raw, e.g. `Lice 4`. Render it as-is — never prefix it with "Lice". */
  liceName: string;
  event: { id: string; slug: string; name: string; status: string } | null;
  matches: LiceMatch[];
}
