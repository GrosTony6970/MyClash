/**
 * The board units and inputs of `block-commitments.test.ts` (split for the 400-line cap).
 * Longsword, on 2026-10-03; every bout is ten minutes.
 */
import {
  ANY_AVAILABILITY,
  checkReferee,
  type RefereeCommitment,
} from '@myclash/rulesets/scheduling/referee-checker';
import { poolBarKey } from '@myclash/schedule-core';
import type { AssignmentBoardPool } from './assignment-board.service';
import type { CommitmentInputs } from './block-commitments';
import { boardClock, buildCommitments, type unitTarget } from './event-commitments';

export type Bout = AssignmentBoardPool['matches'][number];

export const at = (hhmm: string) => `2026-10-03T${hhmm}:00.000Z`;
export const ms = (hhmm: string) => Date.parse(at(hhmm));

export const bout = (
  id: string,
  start: string | null,
  red: string | null,
  blue: string | null,
  over: Partial<Bout> = {},
): Bout => ({
  id,
  scheduledAt: start ? at(start) : null,
  durationMinutes: 10,
  liceId: 'l1',
  redRegistrationId: red,
  blueRegistrationId: blue,
  status: 'scheduled',
  ...over,
});

export const seat = (sideId: string, personId: string | null, kind: 'individual' | 'team') => ({
  sideId,
  kind,
  registrationId: kind === 'team' ? null : sideId,
  personId,
  personName: sideId,
  clubLabel: null,
  colour: null,
  logoUrl: null,
});

export function unit(
  over: Partial<AssignmentBoardPool> & Pick<AssignmentBoardPool, 'id' | 'matches'>,
): AssignmentBoardPool {
  return {
    name: over.id,
    tournamentId: 't-ls',
    tournamentName: 'Longsword',
    liceId: 'l1',
    scheduledStart: over.matches[0]?.scheduledAt ?? null,
    scheduledEnd: null,
    kind: 'pool',
    members: [],
    roleSlots: [],
    ...over,
  };
}

export const poolA = (extra: Bout[] = []) =>
  unit({
    id: 'pool-a',
    name: 'A',
    members: [seat('reg-lea', 'lea', 'individual')],
    matches: [
      bout('a1', '10:00', 'reg-lea', 'reg-paul'),
      bout('a2', '10:10', 'reg-paul', 'reg-marc'),
      ...extra,
    ],
  });

export const bracketUnit = (b: Bout, kind: 'bracket' | 'finals' = 'bracket') =>
  unit({ id: `match-${b.id}`, kind, matchIds: [b.id], matches: [b] });

export const swissUnit = (id: string, round: string, matches: Bout[], members: string[]) =>
  unit({
    id,
    name: `LSW-S${round}`,
    kind: 'swiss',
    swissRoundId: round,
    matchIds: matches.map((m) => m.id),
    members: members.map((reg) => seat(reg, reg.replace('reg-', ''), 'individual')),
    matches,
  });

export const people = new Map(
  ['lea', 'paul', 'marc', 'ann', 'bob', 'cat', 'dan'].map((name) => [`reg-${name}`, name]),
);

export const inputs = (
  units: AssignmentBoardPool[],
  over: Partial<CommitmentInputs> = {},
): CommitmentInputs => ({
  units,
  clock: boardClock(units, (iso) => iso.slice(0, 10)),
  personIdByRegistration: people,
  personIdsByTeam: new Map(),
  assignments: [],
  sessions: [],
  poolBars: new Map(),
  ...over,
});

type FightPool = Extract<RefereeCommitment, { kind: 'fight-pool' }>;

export const spans = (
  units: AssignmentBoardPool[],
  over: Partial<CommitmentInputs> = {},
): FightPool[] =>
  buildCommitments(inputs(units, over)).filter((c): c is FightPool => c.kind === 'fight-pool');
export const spanOf = (
  personId: string,
  units: AssignmentBoardPool[],
  over = {},
): FightPool | undefined => spans(units, over).find((c) => c.personId === personId);

/** Pool bars of Longsword's round 1, as `resolvePoolBlocks` keys them: by Tournament and round. */
export const bars = (...windows: Array<[string, string]>) => roundBars(1, ...windows);

/** Pool bars of one pool round of Longsword (0314). */
export const roundBars = (round: number, ...windows: Array<[string, string]>) =>
  new Map([
    [
      poolBarKey('t-ls', round),
      windows.map(([from, to]) => ({ startMs: ms(from), endMs: ms(to) })),
    ],
  ]);

export const SWITCHES = {
  ownPool: true,
  ownPoolSpan: true,
  twoRoles: true,
  attendWorkshop: true,
  restSlots: 0,
  maxBoutsPerDay: 0,
};

/** The one checker's verdict on `personId` refereeing `target`, every switch on. */
export const judge = (
  personId: string,
  target: ReturnType<typeof unitTarget>,
  commitments: RefereeCommitment[],
) =>
  checkReferee({
    personId,
    target,
    commitments,
    availability: ANY_AVAILABILITY,
    switches: SWITCHES,
  });
