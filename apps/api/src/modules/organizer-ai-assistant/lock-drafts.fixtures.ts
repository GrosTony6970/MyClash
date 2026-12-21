/**
 * What the lock of an Event's referees would do, as its owner answers it, and Claude's draft of it as the
 * tool saves it (slice S8). Shared by the tests of the engine and of the tools. Test-only:
 * `apps/api/tsconfig.build.json` lists it by path.
 *
 * Six assignments. Paul and Jean are told. Anna has no account, Léo's Tournament is a draft, and Marc has
 * refereed all of his. Paul fights at the time of one of his.
 */
import type { ImpossibleDuty, LockCheck } from '../referees/referee-lock.service';
import { ANNA, JEAN, LEO, MARC, PAUL } from './referee-drafts.fixtures';

export const PAUL_FIGHTS: ImpossibleDuty = {
  assignmentId: 'row-1',
  personId: PAUL,
  personName: 'as the board names them',
  unitId: 'pool-3',
  unitName: 'Longsword Open · Pool 3',
  tournamentId: 't-1',
  role: 'director',
  start: '2026-03-14T09:30:00.000Z',
  level: 'impossible',
  reasons: [
    {
      code: 'fights_overlap',
      level: 'impossible',
      against: { kind: 'match', id: 'm-9', label: 'Sabre Open · Pool 1' },
    },
    { code: 'rest', level: 'discouraged', against: null },
  ] as never,
  key: 'the-key-of-paul',
  progress: 'waiting',
  toCome: true,
};
export const lockCheck = (over: Partial<LockCheck> = {}): LockCheck => ({
  duties: 6,
  referees: 5,
  impossible: [],
  people: [
    { personId: PAUL, told: true },
    { personId: MARC, told: 'nothing_to_come' },
    { personId: JEAN, told: true },
    { personId: LEO, told: 'not_public' },
    { personId: ANNA, told: 'no_account' },
  ],
  dutiesNotPublic: 1,
  emptyPlaces: 3,
  dutiesKey: 'the-duties',
  ...over,
});
export const LOCK_ACTION = {
  kind: 'lock_referee_plan',
  duties: 6,
  referees: 5,
  dutiesKey: 'the-duties',
  told: [
    { personId: JEAN, name: 'Jean Martin', club: 'Lyon AMHE' },
    { personId: PAUL, name: 'Paul Petit' },
  ],
  notTold: [
    { personId: ANNA, name: 'Anna Costa', why: 'no_account' },
    { personId: LEO, name: 'Léo Blanc', why: 'not_public' },
    { personId: MARC, name: 'Marc Roux', why: 'nothing_to_come' },
  ],
  dutiesNotPublic: 1,
  emptyPlaces: 3,
  impossible: [] as object[],
};
/** The same, sent anyway over Paul's. */
export const ANYWAY_ACTION = {
  ...LOCK_ACTION,
  impossible: [
    {
      personId: PAUL,
      name: 'Paul Petit',
      key: 'the-key-of-paul',
      unit: 'Longsword Open · Pool 3',
      role: 'Déclarant',
      started: false,
      reasons: [{ code: 'fights_overlap', label: 'Sabre Open · Pool 1' }],
    },
  ],
};
export const UNLOCK_ACTION = { kind: 'unlock_referee_plan', duties: 6, referees: 5 };
export const LOCKED = { duties: 6, referees: 5, isLocked: true };
export const OPEN = { duties: 0, referees: 0, isLocked: false };
