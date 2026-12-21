/**
 * A role given to a referee (`upsert`), and given back once it was taken away: the row stays, inactive,
 * and the database holds one row per person, Event and role (`referee_quals_person_event_role_idx`,
 * 0063; proved on a real Postgres by the cascade probe, `referee-off-list-probe.mjs`). And taken away
 * (`deactivate`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { QualificationsService } from './qualifications.service';

beforeEach(quietFailedCalls);

const TABLE = 'referee_qualifications';
const held = (role: string, active = true, over = {}) => ({
  id: `q-${role}`,
  event_id: 'event-1',
  person_id: 'marc',
  role,
  rating: 4,
  active,
  ...over,
});
function world(rows: object[]) {
  const db = mockSupabase({
    referee_skills: { rows: [{ id: 'director', is_system: true, event_id: null }] },
    [TABLE]: { rows: rows as never, unique: [['person_id', 'event_id', 'role']] },
    global_persons: { rows: [{ id: 'marc', is_referee: false }] },
    events: { rows: [{ id: 'event-1', organization_id: 'org-1' }] },
    event_referees: { rows: [] },
  });
  const service = new QualificationsService(
    db as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
  );
  const give = (rating: number | null = null) =>
    service.upsert('event-1', 'marc', 'director', rating);
  return { db, service, give };
}

describe('a role given to a referee', () => {
  it('that was taken away is their old row, active again, with the rating given now', async () => {
    const { db, give } = world([
      held('director', false),
      held('director', true, { id: 'q-other', event_id: 'event-2' }),
    ]);
    await give();
    const writes = writesTo(db, TABLE);
    expect(writes.map(({ op, row }) => [op, row])).toEqual([
      ['update', { rating: null, active: true, updated_at: expect.any(String) }],
    ]);
    expect(writes[0]!.filters).toEqual([{ method: 'eq', args: ['id', 'q-director'] }]);
    // Whatever its state: an old row asked for as active only would be missed, and the insert refused.
    expect(filtersFor(db.from, TABLE, 'eq').slice(0, 3)).toEqual([
      ['event_id', 'event-1'],
      ['role', 'director'],
      ['person_id', 'marc'],
    ]);
  });

  it('that came back counts toward the three, and one they have does not', async () => {
    const three = ['a', 'b', 'c'].map((role) => held(role));
    const back = world([...three, held('director', false)]);
    await expect(back.give()).rejects.toThrow('at most 3 active qualifications');
    expect(writesTo(back.db, TABLE)).toEqual([]);

    const has = world([...three.slice(1), held('director')]);
    await has.give(2);
    expect(writesTo(has.db, TABLE).map(({ row }) => row)).toMatchObject([{ rating: 2 }]);
  });

  it('a read that fails is a fault, never "no such row" nor "no role yet"', async () => {
    const lost = world([held('director', false)]);
    failCall(lost.db.from, { table: TABLE, verb: 'select', columns: 'id, active' });
    await expect(lost.give()).rejects.toThrow(lostOf('the read of referee_qualifications'));
    const uncounted = world([]);
    failCall(uncounted.db.from, { table: TABLE, verb: 'select', columns: 'id' });
    await expect(uncounted.give()).rejects.toThrow(lostOf('the count of referee_qualifications'));
    expect([...lost.db.writes, ...uncounted.db.writes]).toEqual([]);
  });
});

describe('a role taken away', () => {
  it('leaves the row, inactive: that row and no other', async () => {
    const { db, service } = world([held('director'), held('table')]);
    await service.deactivate('q-director');
    const writes = writesTo(db, TABLE);
    expect(writes.map(({ op, row }) => [op, row])).toEqual([
      ['update', { active: false, updated_at: expect.any(String) }],
    ]);
    expect(writes[0]!.filters).toEqual([{ method: 'eq', args: ['id', 'q-director'] }]);
  });

  it('is never said when the read or the write failed', async () => {
    const lost = world([held('director')]);
    failCall(lost.db.from, { table: TABLE, verb: 'select', columns: 'id' });
    await expect(lost.service.deactivate('q-director')).rejects.toThrow(
      lostOf('the read of referee_qualifications'),
    );
    const unwritten = world([held('director')]);
    failCall(unwritten.db.from, { table: TABLE, verb: 'update' });
    await expect(unwritten.service.deactivate('q-director')).rejects.toThrow(
      lostOf('the write of referee_qualifications'),
    );
  });
});

it('somebody put on the list whose profile could not be marked: the write says so', async () => {
  const { db, service } = world([]);
  failCall(db.from, { table: 'global_persons', verb: 'update' });
  await expect(service.ensureEventReferee('event-1', 'marc', 'marie')).rejects.toThrow(
    lostOf('the write of global_persons'),
  );
});
