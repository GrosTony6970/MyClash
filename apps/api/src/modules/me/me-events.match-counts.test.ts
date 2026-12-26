import { describe, expect, it } from 'vitest';
import { MeEventsService } from './me-events.service';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';

/**
 * Her bout counts past the cut of 1000 rows (ruling 1138): PostgREST can answer 1000 rows at most
 * and says nothing, so the bouts are paged by id, and a long list of Registrations is read in
 * pieces of 200. Her teams' bouts count too (slice 1c-2b, call 11): a team Tournament has no
 * Registration, and a Reserve fights every team Match (ruling 1106).
 */
const counts = (service: MeEventsService, registrationIds: string[], teamIds: string[] = []) =>
  (
    service as unknown as {
      fetchMatchCounts(registrationIds: string[], teamIds: string[]): Promise<Map<string, number>>;
    }
  ).fetchMatchCounts(registrationIds, teamIds);
const mid = (n: number) => `m-${String(n).padStart(4, '0')}`;
const SELECT = 'id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id';

function serviceOver(matches: unknown) {
  const supabase = mockSupabase({ matches } as never);
  return { supabase, service: new MeEventsService(supabase as never, {} as never, {} as never) };
}

describe('MeEventsService bout counts — past 1000 rows', () => {
  it('counts every bout, by id: the 1001st one counts', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({
      id: mid(i),
      red_registration_id: 'r-1',
      blue_registration_id: null,
    }));
    const { supabase, service } = serviceOver({ rows, maxRows: 1000 });

    expect(await counts(service, ['r-1'])).toEqual(new Map([['r-1', 1001]]));
    expect(selectsFor(supabase.from, 'matches')).toEqual(Array(3).fill(SELECT));
    expect(filtersFor(supabase.from, 'matches', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    expect(filtersFor(supabase.from, 'matches', 'gt')).toEqual([
      ['id', mid(999)],
      ['id', mid(1000)],
    ]);
    expect(filtersFor(supabase.from, 'matches', 'limit')).toEqual(Array(3).fill([1000]));
  });

  it('reads 201 Registrations in two pieces, and counts a bout between two pieces once per side', async () => {
    const ids = Array.from({ length: 201 }, (_, i) => `r-${String(i).padStart(3, '0')}`);
    // r-000 is in the first piece, r-200 in the second: the one bout is read by both pieces.
    const { supabase, service } = serviceOver({
      rows: [{ id: 'm-1', red_registration_id: 'r-000', blue_registration_id: 'r-200' }],
    });

    const result = await counts(service, ids);

    expect(result).toEqual(
      new Map([
        ['r-000', 1],
        ['r-200', 1],
      ]),
    );
    // Two pieces, each a page with the bout and the empty one that ends it.
    const first = ids.slice(0, 200).join(',');
    const sides = (list: string) =>
      `red_registration_id.in.(${list}),blue_registration_id.in.(${list})`;
    const asked = filtersFor(supabase.from, 'matches', 'or');
    expect(asked).toEqual([[sides(first)], [sides(first)], [sides('r-200')], [sides('r-200')]]);
    expect(first.split(',')).toHaveLength(200);
  });

  it("counts her team's bouts by the team, on either side, in the same read", async () => {
    const { supabase, service } = serviceOver({
      rows: [
        { id: 'm-1', red_registration_id: 'r-1', blue_registration_id: 'r-9' },
        { id: 'm-2', red_team_id: 'team-lyon', blue_team_id: 'team-x' },
        { id: 'm-3', red_team_id: 'team-y', blue_team_id: 'team-lyon' },
        // Not hers: neither side is her Registration or her team.
        { id: 'm-4', red_team_id: 'team-x', blue_team_id: 'team-y' },
      ],
    });

    expect(await counts(service, ['r-1'], ['team-lyon'])).toEqual(
      new Map([
        ['r-1', 1],
        ['team-lyon', 2],
      ]),
    );
    expect(filtersFor(supabase.from, 'matches', 'or')).toEqual(
      Array(2).fill([
        'red_registration_id.in.(r-1),blue_registration_id.in.(r-1),red_team_id.in.(team-lyon),blue_team_id.in.(team-lyon)',
      ]),
    );
  });

  // Rulings 1182, 1189: `readMySeats` counts the finished team bouts she fought.
  it('counts a finished bout by her Registration, never by her team', async () => {
    const finished = (id: string, sides: Record<string, string>) => ({
      id,
      status: 'completed',
      ...sides,
    });
    const { service } = serviceOver({
      rows: [
        finished('m-1', { red_registration_id: 'r-1', blue_registration_id: 'r-9' }),
        finished('m-2', { red_team_id: 'team-lyon', blue_team_id: 'team-x' }),
        { ...finished('m-3', { blue_team_id: 'team-lyon' }), status: 'running' },
      ],
    });

    expect(await counts(service, ['r-1'], ['team-lyon'])).toEqual(
      new Map([
        ['r-1', 1],
        ['team-lyon', 1],
      ]),
    );
  });

  it('reads no bout when she has no Registration and no team', async () => {
    const { supabase, service } = serviceOver({ rows: [] });

    expect(await counts(service, [], [])).toEqual(new Map());
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('fails the list with the database text when a page is refused', async () => {
    const { service } = serviceOver({ data: null, error: { message: 'boom' } });

    await expect(counts(service, ['r-1'])).rejects.toThrow('My events: bout counts not read: boom');
    await expect(counts(service, [], ['team-lyon'])).rejects.toThrow(
      'My events: bout counts not read: boom',
    );
  });
});
