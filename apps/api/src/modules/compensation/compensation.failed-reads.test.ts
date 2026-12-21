/**
 * The pay of referees over a read that fails: a fault, never "you may not", "no such Event", or a
 * report that pays somebody less.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf, type FailingCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { CompensationService } from './compensation.service';

const TREASURER = 'user-treasurer';
const duty = (id: string, scope: 'pool' | 'lice' | 'match', on: string) => ({
  id,
  event_id: 'event-1',
  person_id: 'gp-1',
  scope_type: scope,
  role: 'arbitre_declarant',
  pool_id: null,
  lice_id: null,
  match_id: null,
  [`${scope}_id`]: on,
});
const bout = (id: string, on: object) => ({
  id,
  pool_id: null,
  lice_id: null,
  match_number_label: `L1-P1-${id}`,
  status: 'completed',
  phases: { type: 'pool' },
  ...on,
});

function pay(fails: FailingCall) {
  const db = mockSupabase({
    events: { rows: [{ id: 'event-1', organization_id: 'club-1' }] },
    organization_members: {
      rows: [{ user_id: TREASURER, organization_id: 'club-1', role: 'admin' }],
    },
    referee_compensation_event_settings: {
      data: { event_id: 'event-1', plan_id: 'plan-1', referee_compensation_plans: { name: 'P' } },
      error: null,
    },
    referee_compensation_plans: {
      data: {
        id: 'plan-1',
        name: 'P',
        referee_compensation_role_rates: [
          {
            id: 'rr-1',
            referee_role: 'arbitre_declarant',
            compensation_phase: 'pool',
            tokens_per_match: 1,
          },
        ],
        referee_compensation_tiers: [],
      },
      error: null,
    },
    referee_assignments: {
      rows: [
        duty('a-1', 'pool', 'pool-1'),
        duty('a-2', 'lice', 'lice-1'),
        duty('a-3', 'match', 'm-3'),
      ],
    },
    matches: {
      rows: [
        bout('m-1', { pool_id: 'pool-1' }),
        bout('m-2', { lice_id: 'lice-1' }),
        bout('m-3', {}),
      ],
    },
    global_persons: { rows: [{ id: 'gp-1', given_name: 'Ada', family_name: 'Liddell' }] },
    referee_compensation_payments: {
      rows: [{ event_id: 'event-1', person_id: 'gp-1', paid: true, paid_at: '2026-11-01' }],
    },
  });
  const asked = failCall(db.from, fails);
  return { service: new CompensationService({ service: db.service } as never), asked };
}

const read = (table: string, columns: string): FailingCall => ({ table, verb: 'select', columns });
/** Each kind of duty reads its bouts: the page, then the empty one after it. */
const bouts = (nth: number): FailingCall => ({
  ...read('matches', 'id, pool_id, lice_id, match_number_label, phases(type)'),
  nth,
});
const report = (service: CompensationService) => service.computeReport('event-1');
const access = (service: CompensationService) => service.requireEventOrgAdmin('event-1', TREASURER);

beforeEach(quietFailedCalls);
afterEach(() => vi.restoreAllMocks());

describe('a compensation read that fails', () => {
  it.each([
    ['the Event', read('events', 'organization_id'), access],
    ["the treasurer's role", read('organization_members', 'role'), access],
    ['one bout', bouts(1), report],
    ['the bouts of a Pool', bouts(3), report],
    ['the bouts of a piste', bouts(5), report],
    [
      'the duties',
      read('referee_assignments', 'id, person_id, scope_type, role, pool_id, lice_id, match_id'),
      report,
    ],
    ['the names', read('global_persons', 'id, given_name, family_name'), report],
    ['the payments', read('referee_compensation_payments', 'person_id, paid, paid_at'), report],
  ])('%s: a fault', async (_what, call, press) => {
    const { service, asked } = pay(call);

    const failure = await Promise.resolve(press(service)).then(
      (answer: unknown) => answer,
      (thrown: unknown) => thrown,
    );

    expect(asked()).toBe(true);
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe(lostOf(`the read of ${call.table}`));
  });

  it('none: the treasurer may, the stranger may not, and the report pays the three duties', async () => {
    const { service } = pay(read('events', 'no such read'));

    await expect(access(service)).resolves.toBe('club-1');
    await expect(service.requireEventOrgAdmin('event-1', 'stranger')).rejects.toThrow(
      'Admin access required',
    );
    await expect(report(service)).resolves.toMatchObject({
      referees: [{ displayName: 'Ada Liddell', totalTokens: 3, paid: true }],
    });
  });
});
