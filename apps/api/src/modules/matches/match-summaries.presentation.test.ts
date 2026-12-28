import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { matchSummaries } from './match-summaries';
import { SUMMARY_BOUTS, summarySeed } from './match-summaries.fixtures';

/**
 * The summary says whether the bout can be presented (ruling 1823): the pad shows its control from
 * it, for one bout (`GET /matches/:id/summary`) and for a whole piste. The bracket bout is made the
 * grand final of a double elimination of 8 in t2; the Pool bout is of t1. Both have their two sides.
 */

const SIDES = {
  red_registration_id: 'reg-anna',
  blue_registration_id: 'reg-chloe',
  red_team_id: null,
  blue_team_id: null,
  locked_at: null,
};
const GRAND_FINAL = 8;

function over(
  settings: Record<string, string>,
  bracketBout: Record<string, unknown> = {},
  eventStatus = 'running',
) {
  const seed = summarySeed();
  const rowsOf = (table: string) => (seed[table] as { rows: Record<string, unknown>[] }).rows;
  const db = mockSupabase({
    ...seed,
    vw_tournament_query_matches: {
      rows: rowsOf('vw_tournament_query_matches').map((row) =>
        row['match_id'] === 'bracket' ? { ...row, bracket_round: GRAND_FINAL } : row,
      ),
    },
    tournaments: {
      rows: rowsOf('tournaments').map((row) => ({
        ...row,
        presentation_from: settings[row['id'] as string],
        events: { status: eventStatus },
      })),
    },
    matches: {
      rows: rowsOf('matches').map((row) => ({
        ...row,
        ...SIDES,
        bracket_slots: null,
        ...(row['id'] === 'bracket'
          ? { bracket_slots: { round: GRAND_FINAL, position: 1 }, ...bracketBout }
          : {}),
      })),
    },
  });
  const read = async () => {
    const summaries = await matchSummaries(db.service as never, SUMMARY_BOUTS, null);
    return Object.fromEntries([...summaries].map(([id, summary]) => [id, summary.presentable]));
  };
  return { db, read };
}

const NONE = { pool: false, bracket: false, swiss: false, bare: false };

/** One bout of the last round of a single elimination of 8, in this place of it. */
const inTheLastRound = async (position: number) => {
  const seed = summarySeed();
  const rowsOf = (table: string) => (seed[table] as { rows: Record<string, unknown>[] }).rows;
  const db = mockSupabase({
    ...seed,
    vw_tournament_query_matches: {
      rows: rowsOf('vw_tournament_query_matches').map((row) =>
        row['match_id'] === 'bracket'
          ? { ...row, bracket_round: 3, phase_type: 'single_elim' }
          : row,
      ),
    },
    phases: { rows: [{ id: 'phase-de', config_json: { bracketSize: 8 } }] },
    matches: {
      rows: rowsOf('matches').map((row) =>
        row['id'] === 'bracket' ? { ...row, bracket_slots: { round: 3, position } } : row,
      ),
    },
  });
  return (await matchSummaries(db.service as never, SUMMARY_BOUTS, null)).get('bracket');
};

describe('the bout for third place, on the summary', () => {
  it('is told from the final, which has the same round token', async () => {
    expect(await inTheLastRound(1)).toMatchObject({ roundToken: 'F', bronzeBout: false });
    expect(await inTheLastRound(2)).toMatchObject({ roundToken: 'F', bronzeBout: true });
  });
});

describe('presentable, on the summary', () => {
  it('is true for the final alone, whatever the setting of the Pools’ Tournament', async () => {
    const { read } = over({ t1: 'quarters', t2: 'finals' });
    expect(await read()).toEqual({ ...NONE, bracket: true });
  });

  it('is by the bout’s own Tournament’s setting', async () => {
    const { read } = over({ t1: 'quarters', t2: 'off' });
    expect(await read()).toEqual(NONE);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a locked final', { locked_at: '2026-12-26T16:00:00Z' }],
    ['a final that waits for a Fighter', { red_registration_id: null }],
  ])('is false for %s', async (_name, bracketBout) => {
    const { read } = over({ t1: 'finals', t2: 'finals' }, bracketBout);
    expect(await read()).toEqual(NONE);
  });

  // The server refuses the press there: the pad shows no control that it would refuse.
  it('is false once the Event is over', async () => {
    const { read } = over({ t1: 'finals', t2: 'finals' }, {}, 'completed');
    expect(await read()).toEqual(NONE);
  });

  it('is read with the reads the summary already makes', async () => {
    const { db, read } = over({ t1: 'finals', t2: 'finals' });

    await read();

    const [bouts, ...others] = selectsFor(db.from, 'matches');
    expect(others).toEqual([]);
    expect(bouts).toContain(
      'id, lice_id, locked_at, red_registration_id, blue_registration_id, red_team_id, blue_team_id,',
    );
    expect(bouts).toContain('bracket_slots(round, position)');
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      'id, weapon, name, slug, scoring_config_json, blind_line_up, seat_weapons, armoury, presentation_from, events(status)',
    ]);
  });
});
