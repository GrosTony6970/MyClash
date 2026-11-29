/**
 * Shared fixtures for the person check's tests (person-clashes*.test.ts).
 *
 * The Event runs on NEW YORK's clock, not Paris's: this machine, the app default zone and the
 * drag fixture are all Europe/Paris, so a Paris time agrees with a dropped zone and proves nothing.
 * Every side key (`reg-*`, `team-*`) is unlike every Person of the Event (`p-*`).
 */
import type { SidePeople } from '@myclash/types/team-view';
import { personClashes, type PersonClashMatch } from './person-clashes';

export const TZ = 'America/New_York';
export const WORDS = {
  elimination: 'Elimination',
  swiss: 'Swiss',
  unknownPerson: 'Unknown fighter',
};

/** `HH:MM` on 13 June 2026 in New York (UTC−4), as an instant. */
export function at(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `2026-06-13T${String((h ?? 0) + 4).padStart(2, '0')}:${String(m ?? 0).padStart(2, '0')}:00.000Z`;
}

export function bout(over: Partial<PersonClashMatch> & { id: string }): PersonClashMatch {
  return {
    matchNumberLabel: over.id,
    roundCode: over.id,
    status: 'scheduled',
    liceId: 'lice-1',
    scheduledAt: at('09:00'),
    durationMinutes: 10,
    redSideId: `reg-red-${over.id}`,
    blueSideId: `reg-blue-${over.id}`,
    redFighterName: null,
    blueFighterName: null,
    phaseType: 'pool',
    phaseId: 'ph-x',
    poolId: null,
    poolName: null,
    tournamentId: 't-x',
    tournamentName: 'X',
    outcome: null,
    ...over,
  };
}

/** A bout of Pool 1 · Longsword Open. */
export const longswordPool = (id: string, hhmm: string, over: Partial<PersonClashMatch> = {}) =>
  bout({
    id,
    scheduledAt: at(hhmm),
    phaseId: 'ph-ls-pool',
    poolId: 'pool-ls-1',
    poolName: 'Pool 1',
    tournamentId: 't-ls',
    tournamentName: 'Longsword Open',
    ...over,
  });

/** A bout of the Longsword Open bracket. */
export const longswordBracket = (id: string, hhmm: string, over: Partial<PersonClashMatch> = {}) =>
  bout({
    id,
    scheduledAt: at(hhmm),
    phaseType: 'single_elim',
    phaseId: 'ph-ls-elim',
    tournamentId: 't-ls',
    tournamentName: 'Longsword Open',
    ...over,
  });

/** A bout of Pool 1 · Rapier Open. */
export const rapierPool = (id: string, hhmm: string, over: Partial<PersonClashMatch> = {}) =>
  bout({
    id,
    scheduledAt: at(hhmm),
    liceId: 'lice-2',
    phaseId: 'ph-rp-pool',
    poolId: 'pool-rp-1',
    poolName: 'Pool 1',
    tournamentId: 't-rp',
    tournamentName: 'Rapier Open',
    ...over,
  });

/** A bout of Pool A · Team Cup, team Lyon in red. */
export const lyonBout = (id: string, hhmm: string, over: Partial<PersonClashMatch> = {}) =>
  bout({
    id,
    scheduledAt: at(hhmm),
    liceId: 'lice-3',
    durationMinutes: 15,
    redSideId: 'team-lyon',
    blueSideId: 'team-paris',
    phaseId: 'ph-team-pool',
    poolId: 'pool-team-a',
    poolName: 'Pool A',
    tournamentId: 't-team',
    tournamentName: 'Team Cup',
    ...over,
  });

export const ANNA = { personId: 'p-anna', personName: 'Anna Roux' };

export const side = (sideId: string, ...people: Array<typeof ANNA>): SidePeople => ({
  sideId,
  people,
});

export function check(
  matches: PersonClashMatch[],
  sides: SidePeople[],
  poolBars: Map<string, Array<{ startMs: number; endMs: number }>> = new Map(),
) {
  return personClashes({ matches, sides, poolBars, tz: TZ, words: WORDS });
}
