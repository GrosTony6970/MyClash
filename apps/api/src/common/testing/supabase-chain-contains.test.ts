/**
 * `contains` on a jsonb list, as the erasure asks it of a draft's addresses: the value is JSON text. An
 * array goes out as a Postgres array, which a jsonb column refuses, so the double refuses it too.
 */
import { describe, expect, it } from 'vitest';
import { supabaseFrom } from './supabase-chain';

const ROWS = [
  { id: 'a', people_emails: ['lea@example.com', null] },
  { id: 'b', people_emails: ['tom@example.com'] },
  { id: 'c', people_emails: null },
];
const drafts = () => supabaseFrom({ drafts: { rows: ROWS } })('drafts').select('id');

describe('contains on a seeded table', () => {
  it('keeps the rows whose list holds every entry asked', async () => {
    const holding = await drafts().contains('people_emails', '["lea@example.com"]');
    expect(holding.data).toEqual([ROWS[0]]);
    const both = await drafts().contains('people_emails', '["lea@example.com","tom@example.com"]');
    expect(both.data).toEqual([]);
  });

  it.each([[['lea@example.com']], ['{"lea":1}'], [{ lea: 1 }]])('refuses %j', (value) => {
    expect(() => drafts().contains('people_emails', value)).toThrow(/contains is not simulated/);
  });
});
