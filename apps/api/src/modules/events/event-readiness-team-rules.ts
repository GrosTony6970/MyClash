import type { ReadinessCheck, ReadinessTournamentSnapshot } from './event-readiness';

/**
 * The row "Team rules" (slice 7a T12, Call 24). Omitted when the Tournament holds no team rule or
 * has no team still in (ruling 1347), its rules readable or not: "every team meets the rules"
 * would then be a vacuous all-clear (the module's rule in `event-readiness.ts`). `warn` when a team
 * breaks a rule or misses data, `ok` otherwise. It warns and never blocks: the organiser may accept
 * a team as it is. Its values are two counts, never a team's name or a rule's kind (C12).
 */
export function teamRulesCheck(tournament: ReadinessTournamentSnapshot): ReadinessCheck[] {
  const counts = tournament.teamRules;
  if (!counts || tournament.teamCount === 0) return [];
  return [
    {
      key: 'teamRules',
      level: counts.broken > 0 || counts.missing > 0 ? 'warn' : 'ok',
      values: { broken: counts.broken, missing: counts.missing },
      tournamentId: tournament.id,
    },
  ];
}
