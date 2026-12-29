import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** 0359: the organiser's answers about entrants exactly level give a bracket seat or a medal. */
const sql = readFileSync(join(__dirname, '..', 'migrations', '0359_level_picks.sql'), 'utf8');

describe('level_picks (0359)', () => {
  it('is closed to the web roles: RLS on, no rule, no write grant', () => {
    expect(sql).toContain('alter table public.level_picks enable row level security');
    expect(sql).not.toMatch(/create\s+policy/i);
    expect(sql).toContain(
      'revoke insert, update, delete on table public.level_picks from anon, authenticated, public',
    );
  });

  it('goes with its Tournament, and takes the two kinds of answer only', () => {
    expect(sql).toMatch(/references public\.tournaments \(id\) on delete cascade/);
    expect(sql).toContain("check (kind in ('seats', 'places'))");
  });
});
