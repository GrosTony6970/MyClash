import { swapRuleRefusal, type SwapRuleRefusal } from '@myclash/types/team-swap';
import { withWho, type SwapScoring } from '@/components/TeamSwapControl';
import type { TeamDuels } from '@/lib/duel-seats';
import type { WizardMatchFormat } from './match-format-form';

/**
 * How a team bout runs (wizard plan, decision 8): Relay, Survivor or a Series of duels. The ONE
 * owner of which card a format is, and of what a switch writes. The card is derived from the
 * format, never stored: duels held → Series of duels; else a swap rule "each team on its own" →
 * Survivor; else Relay (with or without a swap rule).
 *
 * A switch writes only what the new card hides: Survivor and duels play one round per bout, so
 * they set every phase to a single round, and each drops the other's rule. A field that stays
 * shown (the scoring unit, the direction) is never changed for the organiser: a card it would
 * refuse cannot be picked, and the refusal is the scoring's own (`swapRuleRefusal`).
 */
export type TeamBout = 'relay' | 'survivor' | 'duels';
export const TEAM_BOUTS: readonly TeamBout[] = ['relay', 'survivor', 'duels'];

type BoutFormat = Pick<WizardMatchFormat, 'teamDuels' | 'teamSwap' | 'bestOf'>;

export function teamBoutOf(format: Pick<BoutFormat, 'teamDuels' | 'teamSwap'>): TeamBout {
  if (format.teamDuels) return 'duels';
  return format.teamSwap?.who === 'own' ? 'survivor' : 'relay';
}

const ONE_ROUND = { pool: 1, bracket: 1, finals: 1 };

/**
 * Whether the per-phase grid hides its Rounds row: a team Tournament under Survivor or duels, and
 * one round in every phase. A best-of above 1 (stored through the API) stays shown beside its
 * refusal, so the organiser can set it back in place. An individual Tournament never reads a team
 * rule it holds (call 8): its rounds always show.
 */
export const roundsHidden = (form: BoutFormat, team: boolean): boolean =>
  team &&
  teamBoutOf(form) !== 'relay' &&
  Object.values(form.bestOf).every((rounds) => rounds === ONE_ROUND.pool);

/**
 * The series a switch turns on (slice 6, call 1; rulings 1239, 1240): each phase's count is the
 * Tournament's default team size, else 3; the Pools fight every duel, the bracket and the finals
 * stop when decided.
 */
export function duelsOf(teamDefaultSize: number | null): TeamDuels {
  const count = Math.min(10, Math.max(1, teamDefaultSize ?? 3));
  return {
    pool: { count, fightAll: true },
    bracket: { count, fightAll: false },
    finals: { count, fightAll: false },
  };
}

/** `form` switched to `to`. `scoring` is what the swap rule is played with (unit, direction). */
export function withTeamBout<F extends BoutFormat>(
  form: F,
  to: TeamBout,
  teamDefaultSize: number | null,
  scoring: SwapScoring,
): F {
  if (teamBoutOf(form) === to) return form;
  if (to === 'relay') {
    // Leaving survivor drops its rule; any other swap rule stays as it was.
    const teamSwap = form.teamSwap?.who === 'own' ? null : form.teamSwap;
    return { ...form, teamDuels: null, teamSwap };
  }
  if (to === 'survivor') {
    const teamSwap = withWho(form.teamSwap, 'own', { ...scoring, bestOf: ONE_ROUND });
    return { ...form, teamDuels: null, teamSwap, bestOf: { ...form.bestOf, ...ONE_ROUND } };
  }
  return {
    ...form,
    teamSwap: null,
    teamDuels: duelsOf(teamDefaultSize),
    bestOf: { ...form.bestOf, ...ONE_ROUND },
  };
}

/** Why `to` cannot be picked from `form`: the switch's result is a format the scoring refuses. */
export function teamBoutRefusal(
  form: BoutFormat,
  to: TeamBout,
  scoring: SwapScoring,
): SwapRuleRefusal | null {
  if (teamBoutOf(form) === to) return null;
  const next = withTeamBout(form, to, null, scoring);
  return swapRuleRefusal({
    ...scoring,
    // A Swiss best-of, which no screen shows (Import or the API), stays in the question: a switch
    // cannot set it to one round, and survivor plays one round in every phase.
    bestOf: { ...scoring.bestOf, ...next.bestOf },
    teamSwap: next.teamSwap ?? undefined,
    teamDuels: next.teamDuels ?? undefined,
  });
}
