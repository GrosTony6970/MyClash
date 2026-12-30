import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { MatchCompletionService } from './match-completion.service';
import { withStampedRules } from './match-rules.fixtures';

/**
 * The organisers hear that the table decided a winner by hand, and that Re-open or Reset took it back
 * (rulings 2056, 2058). Each notice is of the record: "Anna", cancelled, "Ben" is three messages.
 */
const CLUB = { organization_id: 'org-1', organizations: { slug: 'blue-club' } };
const person = (given_name: string, family_name: string) => ({
  persons: { given_name, family_name },
});
const record = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  match_id: 'm1',
  note: 'Two hits were not seen',
  reason: 'referee_decision',
  score_policy: 'keep_current',
  forfeiting_registration_id: 'reg-ben',
  winner_registration_id: 'reg-anna',
  winner_team_id: null,
  winner: { id: 'reg-anna', ...person('Anna', 'Roux') },
  loser: { id: 'reg-ben', ...person('Ben', 'Lund') },
  parent_forfeit_id: null,
  fighter_outcome: null,
  auto_created: false,
  voided_at: null,
  replaced_at: null,
  tournaments: { event_id: 'event-1', events: CLUB },
  matches: {
    id: 'm1',
    match_number_label: 'L1-P1-M07',
    red_registration_id: 'reg-anna',
    red_team_id: null,
    blue_registration_id: 'reg-ben',
    blue_team_id: null,
    red: { id: 'reg-anna', ...person('Anna', 'Roux') },
    blue: { id: 'reg-ben', ...person('Ben', 'Lund') },
    phases: { config_json: null, tournaments: { weapon: 'longsword', name: 'Open' } },
    pools: { sort_order: 0 },
  },
  ...over,
});

function world(
  records: SupabaseRow[],
  sendImmediate = vi.fn((_job: Record<string, unknown>) => Promise.resolve()),
) {
  const [tables, functions] = withStampedRules({
    match_forfeits: { rows: records },
    matches: { rows: [{ id: 'm1', status: 'completed', phases: { tournament_id: 't1' } }] },
    bracket_slots: { rows: [] },
    organization_members: {
      rows: [
        { organization_id: 'org-1', user_id: 'u-admin', role: 'admin' },
        { organization_id: 'org-1', user_id: 'u-editor', role: 'editor' },
        { organization_id: 'org-2', user_id: 'u-other', role: 'owner' },
      ],
    },
    registrations: { rows: [] },
  });
  const supabase = mockSupabase(tables, {
    ...functions,
    account_emails: () => ({ data: [], error: null }),
  });
  // Undoing a bracket bout empties the sides of the later ones, before the notice reads the record.
  const clearDownstreamOf = vi.fn(async () => {
    for (const row of records) {
      const empty = {
        red_registration_id: null,
        blue_registration_id: null,
        red: null,
        blue: null,
      };
      Object.assign(row['matches'] as object, empty);
    }
  });
  const service = new MatchCompletionService(
    supabase as never,
    {
      assertResultMutationAllowed: vi.fn(async () => undefined),
      tellClosedByReset: vi.fn(async () => undefined),
    } as never,
    { clearDownstreamOf } as never,
    undefined,
    undefined,
    undefined,
    { sendImmediate } as never,
    { get: () => 'myclash.test' } as never,
  );
  const settled = () => new Promise((done) => setTimeout(done, 0));
  return { service, sendImmediate, settled };
}

describe('the notice of a winner decision', () => {
  it('goes to the club’s admins, with the bout’s page, and without the reason', async () => {
    const { service, sendImmediate, settled } = world([record('d1')]);
    service.tellDecision('d1', 'decided');
    await settled();

    expect(sendImmediate).toHaveBeenCalledTimes(1);
    const [job] = sendImmediate.mock.calls[0]!;
    expect(job).toMatchObject({
      kind: 'winner_decision',
      entityId: 'd1',
      userId: 'u-admin',
      url: 'https://admin.myclash.test/org/blue-club/events/event-1/matches/m1',
    });
    expect(job['body']).toContain('Anna Roux wins against Ben Lund by decision');
    expect(job['body']).toContain('Anna Roux gagne contre Ben Lund');
    expect(JSON.stringify(job), 'it can show on a locked phone').not.toContain('Two hits');
  });

  it('that fails is logged, and stops nothing', async () => {
    quietFailedCalls();
    const refused = vi.fn((_job: Record<string, unknown>) => Promise.reject(new Error('redis')));
    const { service, settled } = world([record('d1')], refused);
    expect(() => service.tellDecision('d1', 'decided')).not.toThrow();
    await settled();
    expect(refused).toHaveBeenCalled();
    expect(() => world([]).service.tellDecision('gone', 'decided')).not.toThrow();
  });
});

describe('Re-open or Reset of a decided bout', () => {
  it('tells that the decision was cancelled: another notice than the decision', async () => {
    const { service, sendImmediate, settled } = world([record('d1')]);
    service.tellDecision('d1', 'decided');
    await service.onMatchUncompleted('m1');
    await settled();

    const jobs = sendImmediate.mock.calls.map(([job]) => job);
    expect(jobs).toHaveLength(2);
    expect(new Set(jobs.map((job) => job['subject'])).size).toBe(2);
    expect(jobs[1]!['body']).toContain('Anna Roux wins against Ben Lund was cancelled');
  });

  it('Anna, cancelled, then Ben: three notices, none of them the same', async () => {
    const ben = { winner_registration_id: 'reg-ben', forfeiting_registration_id: 'reg-anna' };
    const first = world([record('d1')]);
    first.service.tellDecision('d1', 'decided');
    await first.service.onMatchUncompleted('m1');
    await first.settled();
    const second = world([record('d2', ben)], first.sendImmediate);
    second.service.tellDecision('d2', 'decided');
    await second.settled();
    const subjects = first.sendImmediate.mock.calls.map(([job]) => job['subject']);
    expect(subjects).toEqual(['d1', 'cancelled-d1', 'd2']);
  });

  it('says nothing of an organiser’s override, nor of a forfeit', async () => {
    for (const over of [{ score_policy: 'explicit' }, { reason: 'injury' }]) {
      const { service, sendImmediate, settled } = world([record('d1', over)]);
      await service.onMatchUncompleted('m1');
      await settled();
      expect(sendImmediate).not.toHaveBeenCalled();
    }
  });
});
