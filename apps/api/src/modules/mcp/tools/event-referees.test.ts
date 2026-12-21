import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, selectsFor, type SupabaseRow } from '../../../common/testing/supabase-chain';
import { qualifications } from '../../organizer-ai-assistant/referee-drafts.fixtures';
import {
  assertOrgRole,
  caller,
  EVENT,
  forbidden,
  harness,
  ORG,
  resetWorld,
  world,
} from './draft-tools.test-helper';
import { eventReferees } from './event-referees';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * `event_referees` (slice S8, ruling 1063.9): the referee list by name, with roles, days and bouts, and
 * whether the plan is locked. Never a rating, though its owner answers them.
 */
const referee = (displayName: string, over: object = {}) => ({
  personId: 'd0000000-0000-4000-8000-000000000001',
  userId: 'e0000000-0000-4000-8000-000000000001',
  unclaimed: false,
  displayName,
  clubLabel: null,
  qualifications: [],
  tournamentIds: [],
  days: [],
  assignments: [],
  totalMatchCount: 0,
  ...over,
});
const LIST = [
  referee('Paul Petit', {
    clubLabel: 'Lyon AMHE',
    qualifications: [
      { skillId: 'director', rating: 5 },
      { skillId: 'camera', rating: 2 },
    ],
    days: [
      { date: '2026-03-14', fromMinute: 540, toMinute: 1440 },
      { date: '2026-03-15', fromMinute: null, toMinute: null },
    ],
    totalMatchCount: 12,
  }),
  referee('anna Costa', { clubLabel: 'club@example.com' }),
  referee('zoe@example.com'),
];
const duty = (over: SupabaseRow): SupabaseRow => ({
  id: 'd-1',
  event_id: EVENT,
  scope_type: 'pool',
  status: 'assigned',
  ...over,
});

const ask = () => {
  const h = harness();
  return { h, result: eventReferees({ event: 'fal-2026' }, caller, h.deps) };
};

beforeEach(() => {
  resetWorld();
  world.tables = { referee_assignments: { rows: [duty({})] } };
  qualifications.listEventReferees.mockResolvedValue(LIST);
});

describe('event_referees', () => {
  it('answers the list by name, the dates, the roles offered and no rating', async () => {
    const { h, result } = ask();
    const answer = await result;
    expect(answer).toEqual({
      event: 'FAL 2026',
      startDate: '2026-03-14',
      endDate: '2026-03-15',
      locked: false,
      roles: ['Déclarant', 'Assesseur', 'Table'],
      referees: [
        { name: 'anna Costa', club: null, roles: [], days: [], bouts: 0 },
        {
          name: 'Paul Petit',
          club: 'Lyon AMHE',
          roles: ['Déclarant'],
          days: [{ date: '2026-03-14', from: '09:00', to: '24:00' }, { date: '2026-03-15' }],
          bouts: 12,
        },
        { name: null, club: null, roles: [], days: [], bouts: 0 },
      ],
    });
    expectNoRawIds(answer);
    expect(JSON.stringify(answer)).not.toContain('@');
    expect(qualifications.listEventReferees).toHaveBeenCalledExactlyOnceWith(EVENT, caller.userId);
    expect(selectsFor(h.supabase.from, 'events')).toContain('start_date, end_date');
    expect(filtersFor(h.supabase.from, 'events', 'eq').at(-1)).toEqual(['id', EVENT]);
  });

  it('says that the plan is locked', async () => {
    world.tables = { referee_assignments: { rows: [duty({ status: 'confirmed' })] } };
    expect(await ask().result).toMatchObject({ locked: true });
  });

  it('answers in maintenance and for an Event that is over: it writes nothing', async () => {
    world.readOnly = true;
    world.eventStatus = 'completed';
    expect(await ask().result).toMatchObject({ event: 'FAL 2026' });
  });

  it('refuses whoever is no admin of the organisation, and an unknown Event, before the list is read', async () => {
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await ask().result).toEqual({
      refusal: "Only the organisation's admins can see the referee list of FAL 2026.",
    });
    expect(assertOrgRole).toHaveBeenLastCalledWith(ORG, caller.userId, 'admin');
    const { deps } = harness();
    const unknown = await eventReferees({ event: 'nowhere' }, caller, deps);
    expect(unknown).toHaveProperty('refusal');
    expect(qualifications.listEventReferees).not.toHaveBeenCalled();
  });
});
