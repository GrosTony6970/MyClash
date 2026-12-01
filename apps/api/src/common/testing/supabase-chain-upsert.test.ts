/**
 * One upsert that names the same row twice is refused, as Postgres refuses it: 21000, "ON CONFLICT DO
 * UPDATE command cannot affect row a second time". The whole statement fails. The double took any
 * rows, and that hid a scan that could never save its findings.
 */
import { describe, expect, it } from 'vitest';
import { supabaseChain, supabaseFrom } from './supabase-chain';

const REFUSED = { data: null, error: { code: '21000' } };
const TWICE = [
  { club: 'a', season: 1, points: 1 },
  { club: 'a', season: 1, points: 2 },
];
const ON_BOTH = { onConflict: 'club, season' };

describe.each([
  ['a seeded table', () => supabaseFrom({ results: { rows: TWICE.slice(0, 1) } })('results')],
  ['a canned answer', () => supabaseChain({ data: { id: 'r' }, error: null })],
])('an upsert of %s', (_kind, table) => {
  it('is refused when two of its rows agree on every conflict column', async () => {
    expect(await table().upsert(TWICE, ON_BOTH)).toMatchObject(REFUSED);
    expect(await table().upsert(TWICE, ON_BOTH).select('club').single()).toMatchObject(REFUSED);
    expect(await table().upsert(TWICE, ON_BOTH).select('club').maybeSingle()).toMatchObject(
      REFUSED,
    );
  });

  it('is taken when its rows differ on one of them', async () => {
    const rows = [TWICE[0], { ...TWICE[1], season: 2 }];
    expect(await table().upsert(rows, ON_BOTH)).toMatchObject({ error: null });
  });

  it('is taken when the cell they share is null: nulls are not equal', async () => {
    const rows = TWICE.map((row) => ({ ...row, season: null }));
    expect(await table().upsert(rows, ON_BOTH)).toMatchObject({ error: null });
  });

  it('is taken when the duplicates are ignored (DO NOTHING), and when it names no column', async () => {
    const ignored = { ...ON_BOTH, ignoreDuplicates: true };
    expect(await table().upsert(TWICE, ignored)).toMatchObject({ error: null });
    expect(await table().upsert(TWICE)).toMatchObject({ error: null });
    expect(await table().upsert(TWICE[0], ON_BOTH)).toMatchObject({ error: null });
  });
});
