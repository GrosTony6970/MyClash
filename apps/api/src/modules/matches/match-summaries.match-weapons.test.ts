import { describe, expect, it } from 'vitest';
import { mockSupabase, queriedTables, selectsFor } from '../../common/testing/supabase-chain';
import { MATCH_WEAPONS_SELECT } from '../armoury/match-weapons-read';
import { matchSummaries } from './match-summaries';
import { SUMMARY_BOUTS, summarySeed } from './match-summaries.fixtures';
import { MatchesService } from './matches.service';

/**
 * The summary carries the bout's own weapons (the Armoury, armoury plan Task 3.4; rulings 1405,
 * 1418, 1422): read only for a bout of a Tournament with an Armoury, by the team on each colour
 * now. The Pool bout is Lyon against Paris in t1; the bracket bout is of t2, with no Armoury.
 */
const team = (id: string) => ({
  id,
  tournament_id: 't1',
  name: id,
  slug: id,
  size: 3,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: [],
});
const STOCK = [{ name: 'Rapier', count: 2 }];
const ROWS = [
  { id: 'w1', match_id: 'pool', team_id: 'lyon', number: 2, weapon: 'Rapier', voided: false },
  { id: 'w2', match_id: 'pool', team_id: 'paris', number: 1, weapon: 'Sabre', voided: false },
  // Voided rows (a weapon replaced, a re-fill, a newer call): never shown. Read without the
  // `voided` filter, blue would gain a number 2 and red's number 2 would read Dagger.
  { id: 'w3', match_id: 'pool', team_id: 'paris', number: 2, weapon: 'Dagger', voided: true },
  { id: 'w4', match_id: 'pool', team_id: 'lyon', number: 2, weapon: 'Dagger', voided: true },
];

function over(
  armoury: unknown,
  weapons: unknown = { rows: ROWS },
  sides: [string, string] = ['lyon', 'paris'],
) {
  const seed = summarySeed();
  const rows = (seed['matches'] as { rows: Record<string, unknown>[] }).rows.map((row) => {
    const teamed = row['id'] === 'pool';
    return {
      ...row,
      status: 'scheduled',
      red_team_id: teamed ? sides[0] : null,
      blue_team_id: teamed ? sides[1] : null,
    };
  });
  const tournaments = (seed['tournaments'] as { rows: Record<string, unknown>[] }).rows.map(
    (row) => (row['id'] === 't1' ? { ...row, armoury } : row),
  );
  const db = mockSupabase({
    ...seed,
    matches: { rows },
    tournaments: { rows: tournaments },
    teams: { rows: [team('lyon'), team('paris')] },
    match_orders: { rows: [] },
    match_weapons: weapons as never,
  });
  const read = () => matchSummaries(db.service as never, SUMMARY_BOUTS, null, { withTeams: true });
  return { db, read };
}

const tablesOf = (db: ReturnType<typeof mockSupabase>) => {
  const counts: Record<string, number> = {};
  for (const table of queriedTables(db.from)) counts[table] = (counts[table] ?? 0) + 1;
  return counts;
};

describe("the bout's own weapons on the summary", () => {
  it('no Armoury: no read of the weapons, no field, the reads of before', async () => {
    const { db, read } = over(null);
    const summaries = await read();
    expect('matchWeapons' in summaries.get('pool')!).toBe(false);
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      'id, weapon, name, slug, scoring_config_json, blind_line_up, seat_weapons, armoury, presentation_from, events(status)',
    ]);
    // The summary's reads before the Armoury, as literals (`match-summaries.seat-weapons.test.ts`).
    expect(tablesOf(db)).toEqual({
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
    });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('an Armoury: each side its list by number, in one read named by its select', async () => {
    const { db, read } = over(STOCK);
    const summaries = await read();
    expect(summaries.get('pool')?.matchWeapons).toEqual({ red: [null, 'Rapier'], blue: ['Sabre'] });
    expect('matchWeapons' in summaries.get('bracket')!).toBe(false);
    // The double answers the seeded row whatever the select names: only the literal goes red.
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      'id, weapon, name, slug, scoring_config_json, blind_line_up, seat_weapons, armoury, presentation_from, events(status)',
    ]);
    // Paged by id: the page that comes back short ends it, so the read asks twice, one select.
    expect([...new Set(selectsFor(db.from, 'match_weapons'))]).toEqual([MATCH_WEAPONS_SELECT]);
    expect(MATCH_WEAPONS_SELECT).toBe('id, match_id, team_id, number, weapon');
  });

  it('follows the teams when the colours are swapped', async () => {
    const summaries = await over(STOCK, { rows: ROWS }, ['paris', 'lyon']).read();
    expect(summaries.get('pool')?.matchWeapons).toEqual({ red: ['Sabre'], blue: [null, 'Rapier'] });
  });

  it('an Armoury and no weapon given: no field', async () => {
    const summaries = await over(STOCK, { rows: [] }).read();
    expect('matchWeapons' in summaries.get('pool')!).toBe(false);
  });

  it("a failed read: 'unknown', and the summary still answers", async () => {
    const refused = { data: null, error: { message: 'down', code: '57014' } };
    const summaries = await over(STOCK, refused).read();
    expect(summaries.get('pool')?.matchWeapons).toBe('unknown');
    expect(summaries.get('pool')?.redTeam).not.toBe('unknown');
  });

  it("is on the bout's public summary", async () => {
    const { db } = over(STOCK);
    const none = {} as never;
    const service = new MatchesService(db as never, none, none, none, none);
    expect(await service.getMatchSummary('pool')).toMatchObject({
      matchWeapons: { red: [null, 'Rapier'], blue: ['Sabre'] },
    });
  });
});
