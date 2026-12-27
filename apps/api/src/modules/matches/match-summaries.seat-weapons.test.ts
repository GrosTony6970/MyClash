import { describe, expect, it } from 'vitest';
import { mockSupabase, queriedTables, selectsFor } from '../../common/testing/supabase-chain';
import { matchSummaries } from './match-summaries';
import { SUMMARY_BOUTS, summarySeed } from './match-summaries.fixtures';
import { MatchesService } from './matches.service';

/**
 * The summary carries the Tournament's weapon per number (slice 7c, Calls 66, 71): only when the
 * list holds a label, from the Tournament read it already makes. The Pool bout is a team bout of
 * Lyon against Paris in t1; the bracket bout is of t2, which names no label.
 */

const team = (id: string) => ({
  id,
  tournament_id: 't1',
  name: id,
  slug: id,
  size: 1,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: [],
});

function over(seatWeapons: unknown) {
  const seed = summarySeed();
  const rows = (seed['matches'] as { rows: Record<string, unknown>[] }).rows.map((row) => {
    const teamed = row['id'] === 'pool';
    return {
      ...row,
      status: 'scheduled',
      red_team_id: teamed ? 'lyon' : null,
      blue_team_id: teamed ? 'paris' : null,
    };
  });
  const tournaments = (seed['tournaments'] as { rows: Record<string, unknown>[] }).rows.map(
    (row) => (row['id'] === 't1' ? { ...row, seat_weapons: seatWeapons } : row),
  );
  const db = mockSupabase({
    ...seed,
    matches: { rows },
    tournaments: { rows: tournaments },
    teams: { rows: [team('lyon'), team('paris')] },
    match_orders: { rows: [] },
  });
  const read = () => matchSummaries(db.service as never, SUMMARY_BOUTS, null, { withTeams: true });
  return { db, read };
}

/** The tables a read asked `from()` for, each with its count. */
const tablesOf = (db: ReturnType<typeof mockSupabase>) => {
  const counts: Record<string, number> = {};
  for (const table of queriedTables(db.from)) counts[table] = (counts[table] ?? 0) + 1;
  return counts;
};

describe('the weapon per number on the summary', () => {
  it("is the bout's Tournament's list, read by the select it already makes", async () => {
    const { db, read } = over(['Longsword', 'Rapier', 'Sabre']);

    const summaries = await read();

    expect(summaries.get('pool')?.seatWeapons).toEqual(['Longsword', 'Rapier', 'Sabre']);
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      'id, weapon, name, slug, scoring_config_json, blind_line_up, seat_weapons, armoury, presentation_from, events(status)',
    ]);
  });

  it('is absent when the Tournament names no label: [], a list of nulls, junk, or nothing', async () => {
    for (const none of [[], [null, null], 'Rapier', 7, undefined]) {
      const summaries = await over(none).read();
      expect('seatWeapons' in summaries.get('pool')!).toBe(false);
    }
    // t2 holds no seat_weapons key at all.
    const summaries = await over(['Rapier']).read();
    expect('seatWeapons' in summaries.get('bracket')!).toBe(false);
  });

  it("a list adds no read: today's tables and counts, with a list and without", async () => {
    const without = over([]);
    await without.read();
    const withList = over(['Longsword', 'Rapier', 'Sabre']);
    await withList.read();

    // The summary's reads before 7c, as literals: a read added to every summary goes red here.
    const today = {
      events: 1,
      lices: 1,
      match_orders: 1,
      matches: 1,
      phases: 1,
      pools: 1,
      // The page, and the empty page that ends it.
      referee_assignments: 2,
      referee_skills: 1,
      teams: 2,
      tournaments: 1,
      vw_tournament_query_matches: 1,
    };
    expect(tablesOf(without.db)).toEqual(today);
    expect(tablesOf(withList.db)).toEqual(today);
    expect(without.db.rpc).not.toHaveBeenCalled();
    expect(withList.db.rpc).not.toHaveBeenCalled();
  });

  it("is on the bout's public summary", async () => {
    const { db } = over(['Longsword', 'Rapier', 'Sabre']);
    const none = {} as never;
    const service = new MatchesService(db as never, none, none, none, none);

    expect(await service.getMatchSummary('pool')).toMatchObject({
      seatWeapons: ['Longsword', 'Rapier', 'Sabre'],
    });
  });
});
