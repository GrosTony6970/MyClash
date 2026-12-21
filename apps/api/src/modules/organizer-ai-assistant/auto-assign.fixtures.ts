/**
 * A plan of auto-assign as the referee board answers it, and Claude's draft of it as the tool saves it
 * (slice S8). Shared by the tests of the engine and of the tool. Test-only: `apps/api/tsconfig.build.json`
 * lists it by path.
 *
 * In Pool 3 Marc directs in place of Paul, and nobody is found for some of its bouts at the table. Pool 1
 * starts before it: its one place takes a director or an assessor, and Jean assesses two of its bouts. The
 * final has no time yet, and nobody. Pool 4 is as it was.
 */
import type { AutoAssignPlan, PlannedPlace, PlannedUnit } from '../referees/auto-assign-changes';
import { JEAN, MARC, PAUL } from './referee-drafts.fixtures';

const place = (over: Partial<PlannedPlace>): PlannedPlace => ({
  slotIndex: 1,
  displayName: null,
  allowedSkillIds: ['director'],
  takes: [],
  leaves: [],
  empty: null,
  isPartly: false,
  ...over,
});
const unit = (unitId: string, over: Partial<PlannedUnit>): PlannedUnit => ({
  unitId,
  unitName: `Longsword Open · ${unitId}`,
  start: null,
  uncheckedFighters: false,
  places: [place({})],
  ...over,
});
const taker = (personId: string, role: string, bouts: string[] | null = null) => ({
  personId,
  name: 'as the board names them',
  role,
  bouts,
});

/** `bouts`: the two bouts of Pool 1 Jean takes, by id. */
export const planOf = (bouts: string[]): AutoAssignPlan => ({
  units: [
    unit('Final', {
      places: [place({ displayName: 'Centre', empty: ['no_qualified_users', 'rest'] })],
    }),
    unit('Pool 3', {
      start: '2026-03-14T09:30:00.000Z',
      uncheckedFighters: true,
      places: [
        place({
          takes: [taker(MARC, 'director')],
          leaves: [{ personId: PAUL, name: 'Paul', role: 'director' }],
        }),
        place({ slotIndex: 2, allowedSkillIds: ['table'], empty: [], isPartly: true }),
        place({ slotIndex: 3, allowedSkillIds: ['camera'] }),
      ],
    }),
    unit('Pool 4', { start: '2026-03-14T08:00:00.000Z' }),
    unit('Pool 1', {
      start: '2026-03-14T08:00:00.000Z',
      places: [
        place({
          allowedSkillIds: ['director', 'assessor'],
          takes: [taker(JEAN, 'assessor', bouts)],
        }),
      ],
    }),
  ],
  keptByHand: 3,
  startedUnits: 2,
});

/** What the board answers of it. */
export const checkOf = (bouts: string[], over: object = {}) => ({
  plan: planOf(bouts),
  planKey: 'a-key',
  changes: true,
  locked: false,
  ...over,
});

const NOBODY = { takes: [], leaves: [], empty: null, isPartly: false };
const POOL_3 = {
  unit: 'Longsword Open · Pool 3',
  start: '2026-03-14T09:30:00.000Z',
  uncheckedFighters: true,
  places: [
    {
      ...NOBODY,
      place: null,
      roles: ['Déclarant'],
      takes: [{ personId: MARC, name: 'Marc Roux', role: null, bouts: null }],
      leaves: [{ personId: PAUL, name: 'Paul Petit' }],
    },
    { ...NOBODY, place: null, roles: ['Table'], empty: [], isPartly: true },
  ],
};
const FINAL = {
  unit: 'Longsword Open · Final',
  start: null,
  uncheckedFighters: false,
  places: [
    { ...NOBODY, place: 'Centre', roles: ['Déclarant'], empty: ['no_qualified_users', 'rest'] },
  ],
};
const JEAN_SHOWN = { personId: JEAN, name: 'Jean Martin', club: 'Lyon AMHE' };

/** The draft of it: by start, with only what is said. `codes`: the codes of the two bouts. */
export const autoAssignAction = (codes: string[]) => ({
  kind: 'auto_assign_referees',
  planKey: 'a-key',
  units: [
    {
      unit: 'Longsword Open · Pool 1',
      start: '2026-03-14T08:00:00.000Z',
      uncheckedFighters: false,
      places: [
        {
          ...NOBODY,
          place: null,
          roles: ['Déclarant', 'Assesseur'],
          takes: [{ ...JEAN_SHOWN, role: 'Assesseur', bouts: codes }],
        },
      ],
    },
    POOL_3,
    FINAL,
  ],
  unitsAsTheyAre: 1,
  keptByHand: 3,
  startedUnits: 2,
});
