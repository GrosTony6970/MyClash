/**
 * A Tournament of more Matches, or an Event of more referee assignments, than one answer of PostgREST
 * holds (1000): every row is read, page after page, so a count and a ranking are whole. Here one answer
 * holds two rows.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import {
  fighterRows,
  GP_JEAN,
  poolBout,
  REG_ADA,
  REG_GRACE_H,
  refereeRows,
  tournament,
  uuid,
} from './tournament-query.tools.fixtures';
import { TournamentQueryToolsService } from './tournament-query.tools.service';
import { queryWords } from './tournament-query.words';

vi.mock('../matches/match-summaries', () => ({ matchSummaries: async () => new Map() }));
beforeEach(quietFailedCalls);

const MATCHES = 'vw_tournament_query_matches';
const EXCHANGES = 'vw_tournament_query_exchange_summary';
const REFEREES = 'vw_tournament_query_referees';

// Five bouts, all won by Ada, one double in each. By id they run against their planned times.
const NUMBERS = [1, 2, 3, 4, 5];
const at = (n: number) => `2026-11-26T09:0${6 - n}:00Z`;
const bouts = NUMBERS.map((n) =>
  poolBout(uuid(n), REG_ADA, REG_GRACE_H, { scheduled_at: at(n), match_number_label: `M0${n}` }),
);
const exchanges = NUMBERS.map((n) => ({
  tournament_id: tournament.tournamentId,
  match_id: uuid(n),
  doubles: 1,
  afterblows: 0,
}));
const duties = NUMBERS.map((n) => ({
  ...refereeRows[0]!,
  assignment_id: uuid(n),
  person_id: GP_JEAN,
  match_id: uuid(n),
}));

type Seed = Parameters<typeof mockSupabase>[0];

function asking(over: Seed = {}) {
  const db = mockSupabase({
    vw_tournament_query_fighters: { rows: fighterRows.map((row) => ({ ...tournamentOf, ...row })) },
    [MATCHES]: { rows: bouts, maxRows: 2 },
    [EXCHANGES]: { rows: exchanges, maxRows: 2 },
    [REFEREES]: { rows: duties, maxRows: 2 },
    ...over,
  });
  const service = new TournamentQueryToolsService({ service: db.service } as never, {} as never);
  const ask = (tool: string, args: Record<string, unknown> = {}) =>
    service.execute(tournament, tool, args, queryWords('en'));
  return { db, ask };
}
const tournamentOf = { tournament_id: tournament.tournamentId };

describe('more rows than one answer holds', () => {
  it('counts every Match and every double', async () => {
    const { items } = await asking().ask('get_tournament_summary');
    expect(items).toEqual([
      { label: 'Fighters', value: 3 },
      { label: 'Matches', value: 5 },
      { label: 'Completed matches', value: 5 },
      { label: 'Doubles', value: 5 },
    ]);
  });

  it('counts every duty of a referee', async () => {
    const { card } = await asking().ask('get_judge_stats', { judge: 'Jean' });
    expect(card).toEqual({ Assignments: 5, Pools: 1, Matches: 5 });
  });

  it.each([
    [MATCHES, 'get_tournament_summary', 'tournament_id', tournament.tournamentId, 'match_id'],
    [EXCHANGES, 'get_tournament_summary', 'tournament_id', tournament.tournamentId, 'match_id'],
    [REFEREES, 'get_judge_stats', 'event_id', tournament.eventId, 'assignment_id'],
  ])('%s: each page in the order of its own key, all columns', async (view, tool, of, id, key) => {
    const { db, ask } = asking();
    await ask(tool, { judge: 'Jean' });
    // Three pages of rows, then the empty one that ends the read.
    expect(selectsFor(db.from, view)).toEqual(Array(4).fill('*'));
    expect(filtersFor(db.from, view, 'eq')).toEqual(Array(4).fill([of, id]));
    expect(filtersFor(db.from, view, 'order')).toEqual(Array(4).fill([key]));
    expect(filtersFor(db.from, view, 'limit')).toEqual(Array(4).fill([1000]));
    expect(filtersFor(db.from, view, 'gt')).toEqual([2, 4, 5].map((n) => [key, uuid(n)]));
  });

  it.each([MATCHES, EXCHANGES])('%s: a page refused is a fault, never fewer rows', async (view) => {
    const error = { code: '57014', message: 'secret' } as never;
    const { ask } = asking({ [view]: { data: null, error } });
    await expect(ask('get_tournament_summary')).rejects.toThrow(OwnWordsError);
  });

  it('a refused page of the referees is a fault too', async () => {
    const error = { code: '57014', message: 'secret' } as never;
    const { ask } = asking({ [REFEREES]: { data: null, error } });
    await expect(ask('get_judge_stats', { judge: 'Jean' })).rejects.toThrow(OwnWordsError);
  });
});

describe('the order of the Matches', () => {
  it('is their planned time, then their label; a Match with no time is last', async () => {
    const more = [
      poolBout(uuid(6), REG_ADA, REG_GRACE_H, { scheduled_at: null, match_number_label: 'M06' }),
      poolBout(uuid(7), REG_ADA, REG_GRACE_H, { scheduled_at: at(5), match_number_label: 'M00' }),
    ];
    const { ask } = asking({ [MATCHES]: { rows: [...more, ...bouts] } });
    const { rows } = await ask('find_matches');
    const labels = rows?.map((row) => row['Match']);
    expect(labels).toEqual(['M00', 'M05', 'M04', 'M03', 'M02', 'M01', 'M06']);
  });
});
