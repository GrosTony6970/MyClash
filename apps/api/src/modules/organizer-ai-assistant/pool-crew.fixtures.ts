/**
 * Claude's draft of the referees of Pool 3 in the draft engine (slice S8): the draft as the tool saves
 * it, what the referee board answers of it, and the Event's rows. Shared by its two test files. Test-only:
 * `apps/api/tsconfig.build.json` lists it by path.
 */
import type { SupabaseRow, TableSeed } from '../../common/testing/supabase-chain';
import type { PlaceCheck, PoolCrewCheck } from '../referees/pool-crew-check';
import {
  MATCH_1,
  MATCH_2,
  POOL_1,
  refereeBoard,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';
import { tournament } from './organizer-ai-assistant.registrations.fixtures';
import { draftRow, EVENT, seededWith } from './organizer-ai-assistant.row-drafts.fixtures';
import { JEAN, MARC, PAUL, refereeTables } from './referee-drafts.fixtures';

export const DIRECTOR = { id: 'director', name: 'Déclarant' };
export const TABLE = { id: 'table', name: 'Table' };
export const ASSESSOR = { id: 'assessor', name: 'Assesseur' };
export const JEAN_SHOWN = { personId: JEAN, name: 'Jean Martin', club: 'Lyon AMHE' };
export const PAUL_SHOWN = { personId: PAUL, name: 'Paul Petit' };
export const MARC_SHOWN = { personId: MARC, name: 'Marc Roux' };
export const ACTION = {
  kind: 'set_pool_crew',
  tournamentId: TOURNAMENT_1,
  name: 'Longsword Open',
  poolId: POOL_1,
  pool: 'Pool 3',
  bouts: 2,
  places: [
    {
      role: DIRECTOR,
      referee: JEAN_SHOWN,
      leaving: [{ ...PAUL_SHOWN, bouts: 1 }],
      own: [{ bout: 'LSW-P3-M01', keeps: [PAUL_SHOWN] }],
      nobodyOn: [],
      warnings: [{ code: 'own_pool', label: 'Longsword Open · Pool 3' }],
    },
    {
      role: TABLE,
      referee: null,
      leaving: [],
      own: [],
      nobodyOn: ['LSW-P3-M01', 'LSW-P3-M02'],
      warnings: [],
    },
  ],
  unchanged: [{ role: ASSESSOR, referee: MARC_SHOWN }],
  uncheckedFighters: false,
};

export const FINE = { level: 'fine', reasons: [] } as const;
export const reason = (code: string, level: 'discouraged' | 'impossible') => ({
  level,
  reasons: [{ code, level, against: { kind: 'pool', id: 'x', label: 'Longsword Open · Pool 3' } }],
});
export const place = (role: string, personId: string | null, over: object = {}): PlaceCheck =>
  ({
    role,
    personId,
    verdict: personId ? FINE : null,
    leaving: [],
    own: [],
    nobodyOn: [],
    unchanged: false,
    ...over,
  }) as PlaceCheck;
export const JEAN_DIRECTS = place('director', JEAN, {
  verdict: reason('own_pool', 'discouraged'),
  leaving: [{ personId: PAUL, bouts: 1 }],
  own: [{ matchId: MATCH_1, keeps: [PAUL] }],
});
export const NO_TABLE = place('table', null, { nobodyOn: [MATCH_1, MATCH_2] });
export const MARC_ASSESSES = place('assessor', MARC, { unchanged: true });
export const CHECK: PoolCrewCheck = {
  locked: false,
  started: false,
  sharesARole: false,
  onePlace: [],
  uncheckedFighters: false,
  bouts: 2,
  places: [JEAN_DIRECTS, NO_TABLE, MARC_ASSESSES],
};
export const with_ = (...places: PlaceCheck[]) => ({ ...CHECK, places });

export const bout = (id: string, label: string): SupabaseRow => ({
  id,
  match_number_label: label,
  phases: {
    config_json: null,
    tournaments: { weapon: 'longsword', name: 'Longsword Open', event_id: EVENT },
  },
  pools: { sort_order: 2 },
  bracket_slots: null,
  swiss_rounds: null,
});
export const pool = (over: SupabaseRow = {}): SupabaseRow => ({
  id: POOL_1,
  name: 'Pool 3',
  phases: { tournament_id: TOURNAMENT_1, tournaments: null },
  ...over,
});
export const tables = (over: Record<string, TableSeed> = {}) => ({
  tournaments: { rows: [tournament()] },
  pools: { data: [pool()], error: null },
  matches: { rows: [bout(MATCH_1, 'M01'), bout(MATCH_2, 'M02')] },
  ...refereeTables(EVENT),
  ...over,
});
/** The read of the Pool is one row; the notice's own read of it is a list, with no team there. */
export const poolRead = (row: SupabaseRow | null): TableSeed => ({ rows: row ? [row] : [] });

export function yes(over: Record<string, TableSeed> = {}, action: object = ACTION) {
  const db = seededWith(tables({ pools: poolRead(pool()), ...over }), [
    draftRow('pool_crew', [action]),
  ]);
  return { db, apply: () => service().applyDraft(EVENT, 'draft-1', 'marie') };
}
export const written = () => refereeBoard.setPoolRole.mock.calls;
export const directs = {
  poolId: POOL_1,
  role: 'director',
  personId: JEAN,
  confirm: true,
  wholePlace: true,
};
export const noTable = {
  poolId: POOL_1,
  role: 'table',
  personId: null,
  confirm: false,
  wholePlace: true,
};
