/**
 * The roles of a place come in the order of the Event's list of roles, then by id: the first one names
 * a place with no name of its own, and auto-assign must not depend on the order of an answer.
 */
import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { StaffingService } from './staffing.service';

const skill = (skill_id: string, sort_order: number, wrapped = false) => ({
  slot_config_id: 'slot-1',
  skill_id,
  referee_skills: wrapped ? [{ sort_order }] : { sort_order },
});
const slot = { id: 'slot-1', phase_type: 'pool', slot_index: 1, display_name: null };

function rolesOf(tables: { own: unknown[]; event: unknown[] }) {
  const db = mockSupabase({
    tournaments: { rows: [{ id: 't-1', event_id: 'e-1' }] },
    events: { rows: [{ id: 'e-1', organization_id: 'o-1' }] },
    tournament_slot_config: {
      rows: tables.own.length > 0 ? [{ ...slot, tournament_id: 't-1' }] : [],
    },
    tournament_slot_allowed_skills: { rows: tables.own as never },
    event_slot_config_default: { rows: [{ ...slot, event_id: 'e-1' }] },
    event_slot_config_default_skills: { rows: tables.event as never },
  });
  const service = new StaffingService(db as never, {} as never);
  return { db, config: service.getResolvedConfigForAssignmentBoard('t-1') };
}

describe('the roles of a place', () => {
  const rows = [skill('zz-own', 4), skill('b', 2), skill('aa', 2, true), skill('director', 1)];
  const ordered = ['director', 'aa', 'b', 'zz-own'];
  const SELECT = 'slot_config_id, skill_id, referee_skills(sort_order)';

  it.each([
    [
      'a Tournament with places of its own',
      { own: rows, event: [] },
      'tournament_slot_allowed_skills',
    ],
    [
      'one that takes the Event’s places',
      { own: [], event: rows },
      'event_slot_config_default_skills',
    ],
  ])('come in the order of the list of roles, on %s', async (_what, tables, table) => {
    const { db, config } = rolesOf(tables);
    expect((await config).pool.map((place) => place.allowedSkillIds)).toEqual([ordered]);
    expect(selectsFor(db.from as never, table)).toEqual([SELECT]);
  });
});
