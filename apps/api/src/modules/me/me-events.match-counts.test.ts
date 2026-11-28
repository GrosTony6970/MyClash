import { describe, expect, it } from 'vitest';
import { MeEventsService } from './me-events.service';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';

/**
 * Her bout counts past the cut of 1000 rows (ruling 1138): PostgREST answers 1000 rows at most
 * and says nothing, so the bouts are paged by id, and a long list of Registrations is read in
 * pieces of 200.
 */
type Counts = Array<{ registrationId: string; count: number }>;
const counts = (service: MeEventsService, ids: string[]) =>
  (service as unknown as { fetchMatchCounts(ids: string[]): Promise<Counts> }).fetchMatchCounts(
    ids,
  );
const mid = (n: number) => `m-${String(n).padStart(4, '0')}`;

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

    expect(await counts(service, ['r-1'])).toEqual([{ registrationId: 'r-1', count: 1001 }]);
    expect(selectsFor(supabase.from, 'matches')).toEqual(
      Array(3).fill('id, red_registration_id, blue_registration_id'),
    );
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

    expect(result).toEqual([
      { registrationId: 'r-000', count: 1 },
      { registrationId: 'r-200', count: 1 },
    ]);
    // Two pieces, each a page with the bout and the empty one that ends it.
    const first = ids.slice(0, 200).join(',');
    const sides = (list: string) =>
      `red_registration_id.in.(${list}),blue_registration_id.in.(${list})`;
    const asked = filtersFor(supabase.from, 'matches', 'or');
    expect(asked).toEqual([[sides(first)], [sides(first)], [sides('r-200')], [sides('r-200')]]);
    expect(first.split(',')).toHaveLength(200);
  });

  it('fails the list with the database text when a page is refused', async () => {
    const { service } = serviceOver({ data: null, error: { message: 'boom' } });

    await expect(counts(service, ['r-1'])).rejects.toThrow('My events: bout counts not read: boom');
  });
});
