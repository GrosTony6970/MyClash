import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { LeagueScoringSystemsService, bumpPatch } from './league-scoring-systems.service';

type Result = { data: unknown; error: { message: string; code?: string } | null };

function buildSupabase(handlers: {
  platformRole?: Result;
  systemById?: Result;
  insertResult?: Result;
  updateResult?: Result;
  leaguesUsingCode?: { count: number | null; error: { message: string } | null };
}) {
  const inserted: unknown[] = [];
  const updated: unknown[] = [];
  const auditInserts: unknown[] = [];

  const service = {
    from: vi.fn((table: string) => {
      if (table === 'platform_roles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi
            .fn()
            .mockResolvedValue(
              handlers.platformRole ?? { data: { role: 'super_admin' }, error: null },
            ),
        };
      }
      if (table === 'leagues') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          // for .select('id', { count: 'exact', head: true }) → returns the count directly
          then: undefined,
          // emulate by overriding eq() to return the count object on resolution:
          // simpler: return the count via a final await — supabase chains resolve when awaited
        } as never;
      }
      if (table === 'league_scoring_systems') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          maybeSingle: vi
            .fn()
            .mockResolvedValue(handlers.systemById ?? { data: null, error: null }),
          insert: vi.fn((payload: unknown) => {
            inserted.push(payload);
            return {
              select: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue(
                handlers.insertResult ?? {
                  data: { id: 'new-id', ...(payload as object) },
                  error: null,
                },
              ),
            };
          }),
          update: vi.fn((payload: unknown) => {
            updated.push(payload);
            const eqMock = vi.fn().mockReturnThis();
            const selectMock = vi.fn().mockReturnThis();
            const singleMock = vi.fn().mockResolvedValue(
              handlers.updateResult ?? {
                data: { id: 'sys-1', ...(payload as object) },
                error: null,
              },
            );
            // .update(...).eq(...).select(...).single()
            const chain: Record<string, unknown> = {
              eq: eqMock,
              select: selectMock,
              single: singleMock,
              then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
            };
            eqMock.mockReturnValue(chain);
            selectMock.mockReturnValue(chain);
            return chain;
          }),
        } as never;
      }
      if (table === 'audit_log') {
        return {
          insert: vi.fn((payload: unknown) => {
            auditInserts.push(payload);
            return Promise.resolve({ data: payload, error: null });
          }),
        };
      }
      return {} as never;
    }),
  };
  return { service: { service }, inserted, updated, auditInserts };
}

function makeNonSuperAdminSupabase() {
  return buildSupabase({ platformRole: { data: null, error: null } });
}

describe('LeagueScoringSystemsService', () => {
  it('rejects non-super-admin callers on create', async () => {
    const { service } = makeNonSuperAdminSupabase();
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(
      svc.create({ code: 'foo', name: 'Foo', pointsByRank: { '1': 10 } }, 'user-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('validates code format', async () => {
    const { service } = buildSupabase({});
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(
      svc.create({ code: 'BadCode!', name: 'X', pointsByRank: { '1': 10 } }, 'user-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects pointsByRank with no entries', async () => {
    const { service } = buildSupabase({});
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(
      svc.create({ code: 'foo', name: 'X', pointsByRank: {} }, 'user-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unknown tie-breakers', async () => {
    const { service } = buildSupabase({});
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(
      svc.create(
        {
          code: 'foo',
          name: 'X',
          pointsByRank: { '1': 10 },
          tieBreakers: ['bogus_dimension'],
        },
        'user-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('inserts a normalised row when validation passes', async () => {
    const { service, inserted } = buildSupabase({
      insertResult: {
        data: { id: 'sys-1', code: 'foo', name: 'Foo' },
        error: null,
      },
    });
    const svc = new LeagueScoringSystemsService(service as never);
    const row = await svc.create(
      {
        code: 'foo_2027',
        name: '  Foo 2027  ',
        pointsByRank: { '1': 50, '2': 40 },
        tieBreakers: ['total_points', 'medal_count'],
        description: 'desc',
      },
      'user-1',
    );
    expect(row.id).toBe('sys-1');
    expect(inserted).toEqual([
      expect.objectContaining({
        code: 'foo_2027',
        name: 'Foo 2027',
        is_builtin: false,
        is_archived: false,
        points_by_rank: { '1': 50, '2': 40 },
        tie_breakers: ['total_points', 'medal_count'],
        description: 'desc',
        created_by_user_id: 'user-1',
      }),
    ]);
  });

  it('translates duplicate-key inserts into ConflictException', async () => {
    const { service } = buildSupabase({
      insertResult: {
        data: null,
        error: { message: 'duplicate key violates unique constraint', code: '23505' },
      },
    });
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(
      svc.create({ code: 'foo', name: 'X', pointsByRank: { '1': 10 } }, 'user-1'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('writes a league.scoring_system.created audit row on successful create', async () => {
    const { service, auditInserts } = buildSupabase({
      insertResult: {
        data: { id: 'sys-1', code: 'foo_2027', name: 'Foo 2027' },
        error: null,
      },
    });
    const svc = new LeagueScoringSystemsService(service as never);
    await svc.create({ code: 'foo_2027', name: 'Foo 2027', pointsByRank: { '1': 10 } }, 'user-1');
    expect(auditInserts).toEqual([
      expect.objectContaining({
        actor_user_id: 'user-1',
        action: 'league.scoring_system.created',
        entity_type: 'league_scoring_system',
        entity_id: 'sys-1',
      }),
    ]);
  });

  it('super-admin can update a built-in row (the is_builtin lock was lifted)', async () => {
    const builtin = {
      id: 'sys-1',
      code: 'ffamhe_tf_2026',
      name: 'FFAMHE TF 2026',
      version: '1.0.0',
      is_builtin: true,
      points_by_rank: { '1': 16, '2': 13 },
      tie_breakers: ['total_points'],
      description: null,
    };
    const { service, updated } = buildVersioningSupabase({
      sourceRow: builtin,
      updateResult: { ...builtin, version: '1.0.1', name: 'FFAMHE TF 2026 Patched' },
      versionsExistingProbe: { data: null, error: null },
    });
    const svc = new LeagueScoringSystemsService(service as never);
    const result = await svc.update('sys-1', { name: 'FFAMHE TF 2026 Patched' }, 'user-1');
    expect(result.version).toBe('1.0.1');
    expect(updated[0]).toMatchObject({ version: '1.0.1', name: 'FFAMHE TF 2026 Patched' });
  });

  // ── Clone behaviour (Slice A) ─────────────────────────────────────────────

  it('clones the built-in into an editable variant', async () => {
    const ffamhe = {
      id: 'sys-builtin',
      code: 'ffamhe_tf_2026',
      name: 'FFAMHE TF 2026',
      is_builtin: true,
      points_by_rank: { '1': 16, '2': 13 },
      tie_breakers: ['total_points', 'medal_count'],
      description: 'Official FFAMHE.',
    };
    const { service, inserted, auditInserts } = buildCloneSupabase({
      source: ffamhe,
      existingCodes: new Set<string>(),
    });
    const svc = new LeagueScoringSystemsService(service as never);
    const cloned = await svc.clone('sys-builtin', 'user-1');
    expect(cloned.code).toBe('ffamhe_tf_2026_copy');
    expect(cloned.name).toBe('FFAMHE TF 2026 (copy)');
    expect(cloned.is_builtin).toBe(false);
    expect(cloned.is_archived).toBe(false);
    expect(cloned.points_by_rank).toEqual({ '1': 16, '2': 13 });
    expect(cloned.tie_breakers).toEqual(['total_points', 'medal_count']);
    expect(inserted[0]).toMatchObject({
      code: 'ffamhe_tf_2026_copy',
      name: 'FFAMHE TF 2026 (copy)',
      is_builtin: false,
      is_archived: false,
      created_by_user_id: 'user-1',
    });
    expect(auditInserts[0]).toMatchObject({
      action: 'league.scoring_system.cloned',
      entity_id: cloned.id,
      payload_json: expect.objectContaining({ source_code: 'ffamhe_tf_2026' }),
    });
  });

  it('clones a non-builtin row', async () => {
    const source = {
      id: 'sys-custom',
      code: 'wma_cup_2025',
      name: 'WMA Cup 2025',
      is_builtin: false,
      points_by_rank: { '1': 20, '2': 15 },
      tie_breakers: ['total_points'],
      description: null,
    };
    const { service } = buildCloneSupabase({ source, existingCodes: new Set() });
    const svc = new LeagueScoringSystemsService(service as never);
    const cloned = await svc.clone('sys-custom', 'user-1');
    expect(cloned.code).toBe('wma_cup_2025_copy');
    expect(cloned.is_builtin).toBe(false);
  });

  it('suffixes the cloned code when the base copy already exists', async () => {
    const source = {
      id: 'sys-1',
      code: 'foo',
      name: 'Foo',
      is_builtin: false,
      points_by_rank: { '1': 10 },
      tie_breakers: ['total_points'],
      description: null,
    };
    const { service } = buildCloneSupabase({
      source,
      existingCodes: new Set(['foo_copy', 'foo_copy_2']),
    });
    const svc = new LeagueScoringSystemsService(service as never);
    const cloned = await svc.clone('sys-1', 'user-1');
    expect(cloned.code).toBe('foo_copy_3');
  });

  it('rejects non-super-admin callers on clone', async () => {
    const { service } = makeNonSuperAdminSupabase();
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(svc.clone('sys-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  // ── Delete behaviour (replaces former archive/restore) ───────────────────

  it('delete() hard-deletes the row when no leagues use the code', async () => {
    const sourceRow = {
      id: 'sys-2',
      code: 'foo',
      name: 'Foo',
      is_builtin: false,
    };
    const { service, deleted, auditInserts } = buildDeleteSupabase({
      systemById: { data: sourceRow, error: null },
      leaguesUsingCount: 0,
    });
    const svc = new LeagueScoringSystemsService(service as never);
    await svc.delete('sys-2', 'user-1');
    expect(deleted).toEqual([{ table: 'league_scoring_systems', id: 'sys-2' }]);
    expect(auditInserts[0]).toMatchObject({
      action: 'league.scoring_system.deleted',
      entity_id: 'sys-2',
      payload_json: expect.objectContaining({ code: 'foo' }),
    });
  });

  it('delete() refuses with ConflictException when leagues still use the code', async () => {
    const sourceRow = {
      id: 'sys-1',
      code: 'wma_cup_2025',
      name: 'WMA Cup 2025',
      is_builtin: false,
    };
    const { service, deleted } = buildDeleteSupabase({
      systemById: { data: sourceRow, error: null },
      leaguesUsingCount: 2,
    });
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(svc.delete('sys-1', 'user-1')).rejects.toBeInstanceOf(ConflictException);
    expect(deleted).toEqual([]); // no DELETE issued
  });

  it('delete() works on built-in rows (lock lifted)', async () => {
    const sourceRow = {
      id: 'sys-builtin',
      code: 'ffamhe_tf_2026',
      name: 'FFAMHE TF 2026',
      is_builtin: true,
    };
    const { service, deleted, auditInserts } = buildDeleteSupabase({
      systemById: { data: sourceRow, error: null },
      leaguesUsingCount: 0,
    });
    const svc = new LeagueScoringSystemsService(service as never);
    await svc.delete('sys-builtin', 'user-1');
    expect(deleted).toEqual([{ table: 'league_scoring_systems', id: 'sys-builtin' }]);
    expect(auditInserts[0]).toMatchObject({
      action: 'league.scoring_system.deleted',
      entity_id: 'sys-builtin',
      payload_json: expect.objectContaining({ code: 'ffamhe_tf_2026' }),
    });
  });

  it('delete() rejects non-super-admin callers', async () => {
    const { service } = makeNonSuperAdminSupabase();
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(svc.delete('sys-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  // ── Versioning behaviour (Slice F.2) ──────────────────────────────────────

  describe('bumpPatch', () => {
    it('bumps the patch component', () => {
      expect(bumpPatch('1.0.0')).toBe('1.0.1');
      expect(bumpPatch('2.3.4')).toBe('2.3.5');
    });

    it('falls back to 1.0.1 on malformed input', () => {
      expect(bumpPatch('not-a-version')).toBe('1.0.1');
      expect(bumpPatch('')).toBe('1.0.1');
      expect(bumpPatch(null)).toBe('1.0.1');
    });
  });

  it('update() bumps version and snapshots the new version', async () => {
    const existing = {
      id: 'sys-1',
      code: 'foo',
      name: 'Foo',
      version: '1.0.0',
      is_builtin: false,
      points_by_rank: { '1': 10 },
      tie_breakers: ['total_points'],
      description: null,
    };
    const { service, updated, versionInserts } = buildVersioningSupabase({
      sourceRow: existing,
      updateResult: {
        ...existing,
        version: '1.0.1',
        name: 'Foo Updated',
      },
      versionsExistingProbe: { data: null, error: null },
    });
    const svc = new LeagueScoringSystemsService(service as never);
    const result = await svc.update('sys-1', { name: 'Foo Updated' }, 'user-1');
    expect(result.version).toBe('1.0.1');
    expect(updated[0]).toMatchObject({ version: '1.0.1', name: 'Foo Updated' });
    expect(versionInserts[0]).toMatchObject({
      league_scoring_system_id: 'sys-1',
      version: '1.0.1',
      name: 'Foo Updated',
      published_by_user_id: 'user-1',
    });
  });

  it('listVersions() returns the versions sorted newest-first', async () => {
    const versions = [
      {
        id: 'v-2',
        league_scoring_system_id: 'sys-1',
        version: '1.0.1',
        published_at: '2026-06-02T00:00:00Z',
      },
      {
        id: 'v-1',
        league_scoring_system_id: 'sys-1',
        version: '1.0.0',
        published_at: '2026-06-01T00:00:00Z',
      },
    ];
    const service = {
      service: {
        from: vi.fn((table: string) => {
          if (table === 'league_scoring_system_versions') {
            const chain: Record<string, unknown> = {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              order: vi.fn(() => ({
                then: (resolve: (v: { data: unknown[]; error: null }) => void) =>
                  resolve({ data: versions, error: null }),
              })),
            };
            return chain;
          }
          return {} as never;
        }),
      },
    };
    const svc = new LeagueScoringSystemsService(service as never);
    const result = await svc.listVersions('sys-1');
    expect(result).toHaveLength(2);
    expect(result[0]?.version).toBe('1.0.1');
    expect(result[1]?.version).toBe('1.0.0');
  });

  it('rollback() applies the target version values and bumps the current version', async () => {
    const existing = {
      id: 'sys-1',
      code: 'foo',
      name: 'Foo Current',
      version: '1.0.2',
      is_builtin: false,
      points_by_rank: { '1': 10, '2': 5 },
      tie_breakers: ['total_points'],
      description: null,
    };
    const target = {
      id: 'v-1',
      league_scoring_system_id: 'sys-1',
      version: '1.0.0',
      name: 'Foo Original',
      points_by_rank: { '1': 16, '2': 13 },
      tie_breakers: ['total_points', 'medal_count'],
      description: 'Original',
      published_at: '2026-05-01T00:00:00Z',
      published_by_user_id: 'user-x',
    };
    const { service, updated, versionInserts } = buildRollbackSupabase({
      sourceRow: existing,
      targetVersion: target,
      updateResult: {
        ...existing,
        version: '1.0.3',
        name: 'Foo Original',
        points_by_rank: { '1': 16, '2': 13 },
        tie_breakers: ['total_points', 'medal_count'],
        description: 'Original',
      },
    });
    const svc = new LeagueScoringSystemsService(service as never);
    const result = await svc.rollback('sys-1', 'v-1', 'user-1');
    expect(result.version).toBe('1.0.3');
    expect(result.name).toBe('Foo Original');
    expect(result.points_by_rank).toEqual({ '1': 16, '2': 13 });
    expect(updated[0]).toMatchObject({
      version: '1.0.3',
      name: 'Foo Original',
      points_by_rank: { '1': 16, '2': 13 },
    });
    expect(versionInserts[0]).toMatchObject({
      league_scoring_system_id: 'sys-1',
      version: '1.0.3',
    });
  });

  it('rollback() accepts built-in rows (lock lifted)', async () => {
    const builtin = {
      id: 'sys-builtin',
      code: 'ffamhe_tf_2026',
      name: 'FFAMHE',
      version: '1.0.1',
      is_builtin: true,
      points_by_rank: { '1': 16 },
      tie_breakers: ['total_points'],
      description: null,
    };
    const target = {
      id: 'v-1',
      league_scoring_system_id: 'sys-builtin',
      version: '1.0.0',
      name: 'FFAMHE original',
      points_by_rank: { '1': 16 },
      tie_breakers: ['total_points'],
      description: null,
      published_at: '2026-05-01T00:00:00Z',
      published_by_user_id: null,
    };
    const { service } = buildRollbackSupabase({
      sourceRow: builtin,
      targetVersion: target,
      updateResult: {
        ...builtin,
        version: '1.0.2',
        name: 'FFAMHE original',
      },
    });
    const svc = new LeagueScoringSystemsService(service as never);
    const result = await svc.rollback('sys-builtin', 'v-1', 'user-1');
    expect(result.version).toBe('1.0.2');
  });

  it('rollback() rejects non-super-admin callers', async () => {
    const { service } = makeNonSuperAdminSupabase();
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(svc.rollback('sys-1', 'v-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rollback() throws when the target version does not exist', async () => {
    const existing = {
      id: 'sys-1',
      code: 'foo',
      name: 'Foo',
      version: '1.0.0',
      is_builtin: false,
      points_by_rank: { '1': 10 },
      tie_breakers: ['total_points'],
      description: null,
    };
    const { service } = buildRollbackSupabase({
      sourceRow: existing,
      targetVersion: null,
      updateResult: existing,
    });
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(svc.rollback('sys-1', 'missing-version', 'user-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  // ── setDefault behaviour (slice 3) ────────────────────────────────────────

  it('setDefault() flips the target row to is_default=true', async () => {
    const target = {
      id: 'sys-target',
      code: 'foo',
      name: 'Foo',
      is_builtin: false,
      is_default: false,
    };
    const { service, updates, auditInserts } = buildSetDefaultSupabase({
      systemById: { data: target, error: null },
      updateResult: { ...target, is_default: true },
    });
    const svc = new LeagueScoringSystemsService(service as never);
    const row = await svc.setDefault('sys-target', 'user-1');
    expect(row.is_default).toBe(true);
    // First UPDATE clears every prior default; second UPDATE sets the new one.
    expect(updates).toEqual([
      expect.objectContaining({
        kind: 'clear-prior',
        payload: expect.objectContaining({ is_default: false }),
      }),
      expect.objectContaining({
        kind: 'set-new',
        id: 'sys-target',
        payload: expect.objectContaining({ is_default: true }),
      }),
    ]);
    expect(auditInserts[0]).toMatchObject({
      action: 'league.scoring_system.default_set',
      entity_id: 'sys-target',
      payload_json: expect.objectContaining({ code: 'foo' }),
    });
  });

  it('setDefault() works on built-in rows (lock lifted, matches slice 2 decisions)', async () => {
    const target = {
      id: 'sys-builtin',
      code: 'ffamhe_tf_2026',
      name: 'FFAMHE TF 2026',
      is_builtin: true,
      is_default: false,
    };
    const { service, updates } = buildSetDefaultSupabase({
      systemById: { data: target, error: null },
      updateResult: { ...target, is_default: true },
    });
    const svc = new LeagueScoringSystemsService(service as never);
    const row = await svc.setDefault('sys-builtin', 'user-1');
    expect(row.is_default).toBe(true);
    expect(updates).toHaveLength(2);
  });

  it('setDefault() rejects non-super-admin callers', async () => {
    const { service } = makeNonSuperAdminSupabase();
    const svc = new LeagueScoringSystemsService(service as never);
    await expect(svc.setDefault('sys-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

// ── Clone-test helper: extends buildSupabase with code-existence lookup ─────

function buildCloneSupabase(opts: {
  source: {
    id: string;
    code: string;
    name: string;
    is_builtin: boolean;
    points_by_rank: Record<string, number>;
    tie_breakers: string[];
    description: string | null;
  };
  existingCodes: Set<string>;
}) {
  const inserted: unknown[] = [];
  const auditInserts: unknown[] = [];

  // Track how many maybeSingle() calls have been made on league_scoring_systems
  // so we can return the source row first (getById), then code-lookup results.
  let maybeSingleCallCount = 0;
  let pendingCodeLookup: string | null = null;

  const service = {
    from: vi.fn((table: string) => {
      if (table === 'platform_roles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'super_admin' }, error: null }),
        };
      }
      if (table === 'league_scoring_systems') {
        const eqMock = vi.fn((column: string, value: unknown) => {
          if (column === 'code') {
            pendingCodeLookup = String(value);
          }
          return chain;
        });
        const chain: Record<string, unknown> = {
          select: vi.fn().mockReturnThis(),
          eq: eqMock,
          maybeSingle: vi.fn(() => {
            maybeSingleCallCount += 1;
            // First call: getById(id) returns the source row
            if (maybeSingleCallCount === 1) {
              return Promise.resolve({ data: opts.source, error: null });
            }
            // Subsequent calls: code-existence lookup
            const code = pendingCodeLookup ?? '';
            const exists = opts.existingCodes.has(code);
            return Promise.resolve({ data: exists ? { id: 'taken' } : null, error: null });
          }),
          single: vi.fn((): Promise<Result> => {
            const inserts = inserted as Array<Record<string, unknown>>;
            const last = inserts[inserts.length - 1] ?? {};
            return Promise.resolve({
              data: { id: 'cloned-id', ...last },
              error: null,
            });
          }),
          insert: vi.fn((payload: unknown) => {
            inserted.push(payload);
            return chain;
          }),
        };
        return chain;
      }
      if (table === 'audit_log') {
        return {
          insert: vi.fn((payload: unknown) => {
            auditInserts.push(payload);
            return Promise.resolve({ data: payload, error: null });
          }),
        };
      }
      return {} as never;
    }),
  };
  return { service: { service }, inserted, auditInserts };
}

// ── Versioning-test helper for update() flow ────────────────────────────────

function buildVersioningSupabase(opts: {
  sourceRow: Record<string, unknown> & { id: string };
  updateResult: Record<string, unknown>;
  versionsExistingProbe: Result;
}) {
  const updated: unknown[] = [];
  const versionInserts: unknown[] = [];
  const auditInserts: unknown[] = [];

  // Track maybeSingle calls on league_scoring_systems to return source row
  // on the first call (getById) and pass-through otherwise.
  let systemsMaybeSingleCalls = 0;

  const service = {
    from: vi.fn((table: string) => {
      if (table === 'platform_roles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'super_admin' }, error: null }),
        };
      }
      if (table === 'league_scoring_systems') {
        const chain: Record<string, unknown> = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn(() => {
            systemsMaybeSingleCalls += 1;
            if (systemsMaybeSingleCalls === 1) {
              return Promise.resolve({ data: opts.sourceRow, error: null });
            }
            return Promise.resolve({ data: null, error: null });
          }),
          single: vi.fn().mockResolvedValue({ data: opts.updateResult, error: null }),
          update: vi.fn((payload: unknown) => {
            updated.push(payload);
            return chain;
          }),
        };
        return chain;
      }
      if (table === 'league_scoring_system_versions') {
        const chain: Record<string, unknown> = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue(opts.versionsExistingProbe),
          insert: vi.fn((payload: unknown) => {
            versionInserts.push(payload);
            return Promise.resolve({ data: payload, error: null });
          }),
        };
        return chain;
      }
      if (table === 'audit_log') {
        return {
          insert: vi.fn((payload: unknown) => {
            auditInserts.push(payload);
            return Promise.resolve({ data: payload, error: null });
          }),
        };
      }
      return {} as never;
    }),
  };
  return { service: { service }, updated, versionInserts, auditInserts };
}

// ── Versioning-test helper for rollback() flow ──────────────────────────────

function buildRollbackSupabase(opts: {
  sourceRow: Record<string, unknown> & { id: string; is_builtin: boolean };
  targetVersion: Record<string, unknown> | null;
  updateResult: Record<string, unknown>;
}) {
  const updated: unknown[] = [];
  const versionInserts: unknown[] = [];
  const auditInserts: unknown[] = [];

  let systemsMaybeSingleCalls = 0;
  let versionsMaybeSingleCalls = 0;

  const service = {
    from: vi.fn((table: string) => {
      if (table === 'platform_roles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'super_admin' }, error: null }),
        };
      }
      if (table === 'league_scoring_systems') {
        const chain: Record<string, unknown> = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn(() => {
            systemsMaybeSingleCalls += 1;
            if (systemsMaybeSingleCalls === 1) {
              return Promise.resolve({ data: opts.sourceRow, error: null });
            }
            return Promise.resolve({ data: null, error: null });
          }),
          single: vi.fn().mockResolvedValue({ data: opts.updateResult, error: null }),
          update: vi.fn((payload: unknown) => {
            updated.push(payload);
            return chain;
          }),
        };
        return chain;
      }
      if (table === 'league_scoring_system_versions') {
        const chain: Record<string, unknown> = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn(() => {
            versionsMaybeSingleCalls += 1;
            // First call: target version lookup (in rollback)
            if (versionsMaybeSingleCalls === 1) {
              return Promise.resolve({ data: opts.targetVersion, error: null });
            }
            // Subsequent: snapshot probe (no existing snapshot for the new version)
            return Promise.resolve({ data: null, error: null });
          }),
          insert: vi.fn((payload: unknown) => {
            versionInserts.push(payload);
            return Promise.resolve({ data: payload, error: null });
          }),
        };
        return chain;
      }
      if (table === 'audit_log') {
        return {
          insert: vi.fn((payload: unknown) => {
            auditInserts.push(payload);
            return Promise.resolve({ data: payload, error: null });
          }),
        };
      }
      return {} as never;
    }),
  };
  return { service: { service }, updated, versionInserts, auditInserts };
}

// ── Delete-test helper: source row + leagues-using count + DELETE capture ───

function buildDeleteSupabase(opts: { systemById: Result; leaguesUsingCount: number }) {
  const deleted: { table: string; id: string }[] = [];
  const auditInserts: unknown[] = [];

  const service = {
    from: vi.fn((table: string) => {
      if (table === 'platform_roles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'super_admin' }, error: null }),
        };
      }
      if (table === 'leagues') {
        // .from('leagues').select('id', { count, head }).or(...) — the
        // chain resolves with { count, error } when awaited.
        const chain: Record<string, unknown> = {
          select: vi.fn().mockReturnThis(),
          or: vi.fn(() => ({
            then: (resolve: (v: { count: number; error: null }) => void) =>
              resolve({ count: opts.leaguesUsingCount, error: null }),
          })),
        };
        return chain;
      }
      if (table === 'league_scoring_systems') {
        // getById uses .select('*').eq('id', id).maybeSingle().
        // delete() uses .delete().eq('id', id) — capture the id.
        const eqOnDelete = vi.fn((_col: string, id: string) => {
          deleted.push({ table: 'league_scoring_systems', id });
          return Promise.resolve({ error: null });
        });
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue(opts.systemById),
          delete: vi.fn().mockReturnValue({ eq: eqOnDelete }),
        };
      }
      if (table === 'audit_log') {
        return {
          insert: vi.fn((payload: unknown) => {
            auditInserts.push(payload);
            return Promise.resolve({ data: payload, error: null });
          }),
        };
      }
      return {} as never;
    }),
  };
  return { service: { service }, deleted, auditInserts };
}

// ── setDefault-test helper: source row + two-UPDATE capture ─────────────────

function buildSetDefaultSupabase(opts: {
  systemById: Result;
  updateResult: Record<string, unknown>;
}) {
  const updates: Array<{ kind: 'clear-prior' | 'set-new'; id?: string; payload: unknown }> = [];
  const auditInserts: unknown[] = [];
  let systemsUpdateCalls = 0;

  const service = {
    from: vi.fn((table: string) => {
      if (table === 'platform_roles') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'super_admin' }, error: null }),
        };
      }
      if (table === 'league_scoring_systems') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue(opts.systemById),
          single: vi.fn().mockResolvedValue({ data: opts.updateResult, error: null }),
          update: vi.fn((payload: unknown) => {
            systemsUpdateCalls += 1;
            // 1st UPDATE = .update(...).eq('is_default', true) → resolves with { error: null }.
            // 2nd UPDATE = .update(...).eq('id', target).select('*').single() → resolves with row.
            if (systemsUpdateCalls === 1) {
              updates.push({ kind: 'clear-prior', payload });
              const eqMock = vi.fn(() => Promise.resolve({ error: null }));
              return { eq: eqMock };
            }
            updates.push({ kind: 'set-new', id: 'sys-target', payload });
            // Capture the id from the eq() call
            const eqMock = vi.fn((_col: string, id: string) => {
              const last = updates[updates.length - 1];
              if (last) last.id = id;
              return {
                select: vi.fn().mockReturnThis(),
                single: vi.fn().mockResolvedValue({ data: opts.updateResult, error: null }),
              };
            });
            return { eq: eqMock };
          }),
        };
      }
      if (table === 'audit_log') {
        return {
          insert: vi.fn((payload: unknown) => {
            auditInserts.push(payload);
            return Promise.resolve({ data: payload, error: null });
          }),
        };
      }
      return {} as never;
    }),
  };
  return { service: { service }, updates, auditInserts };
}
