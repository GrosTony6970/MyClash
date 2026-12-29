/**
 * A result corrected after the Event (ruling 1941): the place and the best win of a recap come from two reads, and
 * the place is kept ten minutes. They must never contradict each other. The kept rankings are the real ones here.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { KeptPlacementsService } from '../tournament-placement/kept-placements.service';
import { foughtByTeam, inATeam, teamRow } from './deeds.fixtures';
import {
  cardOf,
  type fighterTables,
  fought,
  inBracket,
  played,
  recapWorld,
} from './fighter.fixtures';

type Tables = ReturnType<typeof fighterTables>;
const LAST_CHANGE = 'updated_at, phases!inner(tournament_id)';

beforeEach(() => quietFailedCalls());

/** Léa lost the final 4–5, and the ranking is made from the bout as it is when it is asked for. */
function world(change: (tables: Tables) => void = () => undefined) {
  let tables!: Tables;
  const made = recapWorld((seeded) => {
    tables = seeded;
    const final = fought('m-final', [4, 5], {
      ...inBracket(3),
      started_at: '2026-12-26T16:00:00Z',
    });
    tables.matches.rows.push(played(final));
    change(tables);
  });
  const final = tables.matches.rows.find(({ id }) => id === 'm-final')!;
  const ranking = vi.fn(async (_tournamentId: string) => {
    const place = final.winner_registration_id === 'r-longsword' ? 1 : 2;
    const placement = { place, totalRanked: 12, resultKind: 'final' };
    return { decided: true, ordered: [], byEntrantId: new Map([['r-longsword', placement]]) };
  });
  const kept = new KeptPlacementsService({ getTournamentPlacements: ranking } as never);
  made.placements.of.mockImplementation(kept.of.bind(kept) as never);
  /** What a write of the bout does in the database: the trigger of migration 0181 moves \`updated_at\`. */
  const write = (row: SupabaseRow, at: string) => {
    const it = tables.matches.rows.indexOf(final);
    Object.assign(tables.matches.rows[it]!, row, { updated_at: at });
  };
  const toHer = (at: string) =>
    write({ red_score: 5, blue_score: 4, winner_registration_id: 'r-longsword' }, at);
  return { ...made, ranking, write, toHer };
}

const said = async (recap: ReturnType<typeof world>['recapOf']) => {
  const answer = await recap();
  const { hers, other, stage } = cardOf(answer, 'bestWin')!;
  const best = `${hers}–${other} ${stage?.token ?? stage?.pool}`;
  return { place: cardOf(answer, 'places')?.best.place, best };
};

describe('a corrected result', () => {
  it('moves the place at the next opening, with the best win: they never contradict', async () => {
    const { recapOf, ranking, toHer } = world();
    expect(await said(recapOf)).toEqual({ place: 2, best: '3–1 Pool 3' });
    toHer('2026-12-27T18:05:00.000001+00:00');
    expect(await said(recapOf)).toEqual({ place: 1, best: '5–4 F' });
    expect(ranking).toHaveBeenCalledTimes(2);
  });

  it('two hundred who open it together after the correction share one ranking', async () => {
    const { recapOf, ranking, toHer } = world();
    await recapOf();
    expect(ranking.mock.calls).toEqual([['t-longsword']]);
    toHer('2026-12-27T18:05:00+00:00');
    await Promise.all(Array.from({ length: 200 }, () => recapOf()));
    expect(ranking).toHaveBeenCalledTimes(2);
  });

  it('with no change there is no second ranking, and another Tournament’s change is none', async () => {
    const { recapOf, ranking } = world((tables) =>
      tables.matches.rows.push({
        ...played(fought('m-other', [1, 5], { red_registration_id: '0pp0-other' }), 't-sabre'),
        updated_at: '2026-12-27T18:05:00+00:00',
      }),
    );
    await recapOf();
    await recapOf();
    expect(ranking).toHaveBeenCalledTimes(1);
  });
});

/** Two Fighters exactly level: the Tournament has no place to show until the organiser answers (0359). */
describe('the organiser says who comes first', () => {
  const answered = (at: string) => ({
    tournament_id: 't-longsword',
    kind: 'places',
    groups: [],
    picked_at: at,
  });

  it('moves the place at the next opening, though no bout changed; and so does a second answer', async () => {
    let tables!: Tables;
    const { recapOf, ranking } = world((seeded) => (tables = seeded));
    await recapOf();
    tables.level_picks.rows.push(answered('2026-12-27T18:00:00+00:00'));
    await recapOf();
    expect(ranking).toHaveBeenCalledTimes(2);
    tables.level_picks.rows.push(answered('2026-12-27T18:02:00+00:00'));
    await recapOf();
    await recapOf();
    expect(ranking).toHaveBeenCalledTimes(3);
  });

  it('that cannot be read is a fault: a place is never guessed', async () => {
    const { db, placements, recapOf } = world();
    const made = failCall(db.from, { table: 'level_picks', verb: 'select', columns: 'picked_at' });
    await expect(recapOf()).rejects.toThrow(lostOf('the read of level_picks'));
    expect(made()).toBe(true);
    expect(placements.of).not.toHaveBeenCalled();
  });
});

describe('the last change of a Tournament', () => {
  it('is the newest `updated_at` of the bouts of all its phases, read once for each recap', async () => {
    const { db, placements, recapOf, write } = world();
    write({}, '2026-12-27T18:05:00+00:00');
    await recapOf();
    expect(placements.of.mock.calls).toEqual([['t-longsword', true, '2026-12-27T18:05:00+00:00']]);
    expect(selectsFor(db.from, 'matches').filter((select) => select === LAST_CHANGE)).toHaveLength(
      1,
    );
    expect(filtersFor(db.from, 'matches', 'eq')).toContainEqual([
      'phases.tournament_id',
      't-longsword',
    ]);
    expect(filtersFor(db.from, 'matches', 'order')).toContainEqual([
      'updated_at',
      { ascending: false },
    ]);
  });

  it('two teams of one Tournament are one read, and one ranking', async () => {
    const { db, placements, recapOf } = recapWorld((tables) => {
      inATeam(tables);
      const late = foughtByTeam('m-late', [1, 5], { red_team_id: 'team-late' });
      inATeam(tables, [late], teamRow({ id: 'team-late', name: 'Les Tardifs' }));
    });
    await recapOf();
    expect(placements.of.mock.calls.map(([id]) => id)).toEqual(['t-longsword', 't-teams']);
    expect(selectsFor(db.from, 'matches').filter((select) => select === LAST_CHANGE)).toHaveLength(
      2,
    );
  });

  it('that cannot be read is a fault, as a ranking is: a place is never guessed', async () => {
    const { db, placements, recapOf } = world();
    const made = failCall(db.from, { table: 'matches', verb: 'select', columns: LAST_CHANGE });
    await expect(recapOf()).rejects.toThrow(lostOf('the read of matches'));
    expect(made()).toBe(true);
    expect(placements.of).not.toHaveBeenCalled();
  });
});
