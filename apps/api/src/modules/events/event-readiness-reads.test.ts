import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { readPoolPlaces, readScoredLices } from './event-readiness-reads';

/** What the readiness checklist reads of the Event's accounts and Staffing (UX U17, U18). */
const EVENT = 'event-1';

describe('the pistes with a scorekeeper', () => {
  it('are those of an account that can score: one that is off, or at the desk, keeps its pistes', async () => {
    const at = (lice_id: string, status: string, role: string) => ({
      ...{ event_id: EVENT, lice_id, event_staff_accounts: { status, role } },
    });
    const { service, from } = mockSupabase({
      event_staff_lice_assignments: {
        rows: [
          at('l1', 'active', 'scoring'),
          at('l2', 'disabled', 'scoring'),
          at('l3', 'active', 'checkin'),
        ],
      },
    });
    await expect(readScoredLices(service as never, EVENT)).resolves.toEqual(['l1']);
    expect(selectsFor(from, 'event_staff_lice_assignments')[0]).toBe(
      'lice_id, event_staff_accounts!inner(status, role)',
    );
  });
});

describe('the referee places of a Pool', () => {
  it("are the Tournament's own, else the Event's, each with the roles it takes", async () => {
    const own = (phase_type: string, ...skills: string[]) => ({
      ...{ tournament_id: 't1', phase_type },
      tournament_slot_allowed_skills: skills.map((skill_id) => ({ skill_id })),
    });
    const { service, from } = mockSupabase({
      tournament_slot_config: {
        rows: [own('pool', 'arbitre_table', 'arbitre_declarant'), own('bracket', 'arbitre_table')],
      },
      event_slot_config_default: {
        rows: [
          {
            ...{ event_id: EVENT, phase_type: 'pool' },
            event_slot_config_default_skills: [{ skill_id: 'arbitre_declarant' }],
          },
        ],
      },
    });
    const places = await readPoolPlaces(service as never, EVENT, ['t1', 't2']);
    expect([...places]).toEqual([
      ['t1', [['arbitre_table', 'arbitre_declarant']]],
      ['t2', [['arbitre_declarant']]],
    ]);
    expect(selectsFor(from, 'tournament_slot_config')[0]).toBe(
      'tournament_id, phase_type, tournament_slot_allowed_skills(skill_id)',
    );
    expect(selectsFor(from, 'event_slot_config_default')[0]).toBe(
      'phase_type, event_slot_config_default_skills(skill_id)',
    );
  });
});
