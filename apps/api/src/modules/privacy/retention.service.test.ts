import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RetentionService, __testing } from './retention.service';

interface Deletion {
  table: string;
  column: string;
  cutoff: string;
}

function makeSupabase(
  settings: Record<string, unknown>,
  failing: { table: string; error: { code: string; message: string } } | null = null,
) {
  const deletions: Deletion[] = [];
  const service = {
    from(table: string) {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: () => Promise.resolve({ data: settings, error: null }),
        update: () => chain,
        // The filters of the people drafts' close (retention.drafts.test.ts): it closes none here.
        in: () => chain,
        is: () => chain,
        lt: () => chain,
        delete: () => {
          const deleteChain: Record<string, unknown> = {
            lt: (column: string, cutoff: string) => {
              deletions.push({ table, column, cutoff });
              return deleteChain;
            },
            select: () =>
              Promise.resolve(
                failing?.table === table
                  ? { data: null, error: failing.error }
                  : { data: [], error: null },
              ),
          };
          return deleteChain;
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: null, error: null }).then(resolve),
      };
      return chain;
    },
  };
  return { supabase: { service } as never, deletions };
}

const BASE = {
  enabled: true,
  guest_session_days: 90,
  ai_usage_log_days: 365,
  broadcast_recipient_days: 365,
  audit_log_days: 0,
  spar_flag_days: 730,
};

describe('RetentionService.runSweep', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs a failed sweep by its table, column and code in words, never the message', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { supabase } = makeSupabase(BASE, {
      table: 'global_person_claim_tokens',
      error: { code: '42703', message: 'column "expires_at" does not exist near lea@example.test' },
    });
    const removed = await new RetentionService(supabase).runSweep();
    expect(removed['global_person_claim_tokens']).toBe(0);
    expect(error.mock.calls).toEqual([
      ['retention sweep global_person_claim_tokens.expires_at: undefined_column (42703)'],
    ]);
  });

  it('leaves the audit log alone at the default horizon', async () => {
    const { supabase, deletions } = makeSupabase(BASE);
    await new RetentionService(supabase).runSweep();

    // 0 means keep forever. The audit log is a governance record; sweeping it
    // would destroy history about people who never asked for erasure.
    expect(deletions.some((d) => d.table === 'audit_log')).toBe(false);
  });

  it('sweeps the audit log only once an operator sets a horizon', async () => {
    const { supabase, deletions } = makeSupabase({ ...BASE, audit_log_days: 730 });
    await new RetentionService(supabase).runSweep();
    expect(deletions.some((d) => d.table === 'audit_log')).toBe(true);
  });

  it('uses each table’s real timestamp column, which is not uniform', async () => {
    const { supabase, deletions } = makeSupabase(BASE);
    await new RetentionService(supabase).runSweep();

    const column = (table: string) => deletions.find((d) => d.table === table)?.column;
    // ai_usage_log is the odd one out; assuming created_at here would 400 the
    // query and read as "nothing old enough to delete".
    expect(column('ai_usage_log')).toBe('called_at');
    expect(column('platform_ai_usage_log')).toBe('created_at');
    expect(column('fighter_ai_usage_log')).toBe('created_at');
    expect(column('guest_sessions')).toBe('expires_at');
  });

  it('always sweeps expired claim tokens, with no configurable horizon', async () => {
    const { supabase, deletions } = makeSupabase(BASE);
    await new RetentionService(supabase).runSweep();
    expect(deletions.some((d) => d.table === 'global_person_claim_tokens')).toBe(true);
  });

  it('forgets after a day what Undo could put back on a schedule', async () => {
    const { supabase, deletions } = makeSupabase(BASE);
    await new RetentionService(supabase).runSweep();
    const swept = deletions.find((d) => d.table === 'schedule_changes');
    expect(swept?.column).toBe('created_at');
    const hours = (Date.now() - Date.parse(swept!.cutoff)) / 3_600_000;
    expect(hours).toBeCloseTo(24, 1);
  });

  it('deletes nothing at all when disabled', async () => {
    const { supabase, deletions } = makeSupabase({ ...BASE, enabled: false });
    const removed = await new RetentionService(supabase).runSweep();
    expect(deletions).toEqual([]);
    expect(removed).toEqual({ 'organizer_ai_assistant_drafts.closed': 0 });
  });

  it('computes the cutoff from the horizon in days', async () => {
    const { supabase, deletions } = makeSupabase(BASE);
    const before = Date.now();
    await new RetentionService(supabase).runSweep();

    const guest = deletions.find((d) => d.table === 'guest_sessions');
    const ageMs = before - new Date(guest!.cutoff).getTime();
    expect(ageMs).toBeGreaterThan(89 * 24 * 60 * 60 * 1000);
    expect(ageMs).toBeLessThan(91 * 24 * 60 * 60 * 1000);
  });

  it('deletes safety flags by created_at once they are 730 days old', async () => {
    const { supabase, deletions } = makeSupabase(BASE);
    const before = Date.now();
    await new RetentionService(supabase).runSweep();
    const after = Date.now();

    const flags = deletions.filter((d) => d.table === 'spar_flags');
    expect(flags).toHaveLength(1);
    expect(flags[0]!.column).toBe('created_at');
    // The sweep reads its own clock between `before` and `after`, so its cutoff lies in that bracket.
    const day = 24 * 60 * 60 * 1000;
    const cutoff = new Date(flags[0]!.cutoff).getTime();
    expect(cutoff).toBeGreaterThanOrEqual(before - 730 * day);
    expect(cutoff).toBeLessThanOrEqual(after - 730 * day);
  });

  it('keeps safety flags when the horizon is 0', async () => {
    const { supabase, deletions } = makeSupabase({ ...BASE, spar_flag_days: 0 });
    await new RetentionService(supabase).runSweep();
    expect(deletions.some((d) => d.table === 'spar_flags')).toBe(false);
  });

  it('defaults the safety-flag horizon to 730 days when the row has none', async () => {
    const { spar_flag_days: _omit, ...withoutFlags } = BASE;
    const { supabase } = makeSupabase(withoutFlags);
    expect((await new RetentionService(supabase).getSettings()).sparFlagDays).toBe(730);
  });

  it('round-trips sparFlagDays through the settings read and update', async () => {
    const { supabase } = makeSupabase({ ...BASE, spar_flag_days: 365 });
    const service = new RetentionService(supabase);
    expect((await service.getSettings()).sparFlagDays).toBe(365);
    expect((await service.updateSettings({ sparFlagDays: 365 }, 'actor-1')).sparFlagDays).toBe(365);
  });

  it('writes the patch to spar_flag_days', async () => {
    const updates: Record<string, unknown>[] = [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: () => Promise.resolve({ data: BASE, error: null }),
      update: (row: Record<string, unknown>) => {
        updates.push(row);
        return chain;
      },
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(resolve),
    };
    const supabase = { service: { from: () => chain } } as never;
    await new RetentionService(supabase).updateSettings({ sparFlagDays: 100 }, 'actor-1');
    expect(updates[0]).toMatchObject({ spar_flag_days: 100 });
  });

  it('never sweeps a table holding competition results', async () => {
    // Results are a public record (Art. 17(3)) and must not have a horizon at
    // all — not even one an operator could set by accident.
    const swept = new Set(__testing.SWEEPS.map((s) => s.table));
    for (const table of ['matches', 'match_events', 'registrations', 'persons', 'global_persons']) {
      expect(swept.has(table), `${table} must never be swept`).toBe(false);
    }
  });
});
