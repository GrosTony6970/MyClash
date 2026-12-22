import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../common/log-reason';
import { warningsOf } from '../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo, type TableSeed } from '../common/testing/supabase-chain';
import { fetchHemaRatingsProfile } from '../modules/hema-ratings/hema-ratings.service';
import type * as HemaRatingsServiceModule from '../modules/hema-ratings/hema-ratings.service';
import { HemaRatingsSyncWorker } from './hema-ratings-sync.worker';

/**
 * One night of the sync, and the copies it keeps (operator ruling 1519): the last 7 days, deleted
 * after a good night only. A night whose list is empty stores nothing: the readers take the newest
 * copy, so an empty one would leave every Fighter unrated.
 */
vi.mock('../modules/hema-ratings/hema-ratings.service', async (importOriginal) => ({
  ...(await importOriginal<typeof HemaRatingsServiceModule>()),
  fetchHemaRatingsProfile: vi.fn(),
}));

const LIST = '<a href="/fighters/details/990001/">Invented Fencer</a> Invented Club';
const SNAPSHOTS = 'hema_ratings_snapshots';
const profile = {
  id: '990001',
  name: 'Invented Fencer',
  club: 'Invented Club',
  nationality: null,
  detailsUrl: 'https://hemaratings.com/fighters/details/990001/',
  ratings: [],
};

/** Runs the night of 2026-12-22 over a site that answers `page`. */
async function night(page: string, seeds: Record<string, TableSeed> = {}) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(page)));
  const supabase = mockSupabase({
    global_persons: { rows: [{ hema_ratings_id: '990001' }] },
    events: { rows: [] },
    hema_rating_history: { rows: [] },
    [SNAPSHOTS]: { rows: [] },
    ...seeds,
  });
  const queue = {} as never;
  const flags = { isEnabled: vi.fn().mockResolvedValue(false) } as never;
  const worker = new HemaRatingsSyncWorker(queue, supabase as never, flags);
  const failure = await worker.process({ id: 'night' } as never).catch((error: unknown) => error);
  const writes = writesTo(supabase, SNAPSHOTS);
  return { failure, writes, kinds: writes.map((write) => write.op) };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-22T03:30:00Z'), toFake: ['Date'] });
  vi.mocked(fetchHemaRatingsProfile).mockReset().mockResolvedValue(profile);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the copies a night of the HEMA Ratings sync keeps', () => {
  it('a good night stores its copy, then deletes those older than 7 days', async () => {
    const { failure, writes, kinds } = await night(LIST);

    expect(failure).toBeUndefined();
    expect(kinds).toEqual(['insert', 'delete']);
    expect(writes[1]!.filters).toEqual([
      { method: 'lt', args: ['synced_at', '2026-12-15T03:30:00.000Z'] },
    ]);
  });

  it('an empty list is a failed night: nothing is stored, nothing is deleted', async () => {
    const { failure, kinds } = await night('<html>Under maintenance</html>');

    expect(failure).toEqual(new Error('hemaratings.com listed no fighter: no copy stored'));
    expect(kinds).toEqual([]);
  });

  it('a night that reads no rating page stores its list and deletes nothing', async () => {
    const warnings = warningsOf(HemaRatingsSyncWorker.name);
    vi.mocked(fetchHemaRatingsProfile).mockRejectedValue(
      new OwnWordsError('hemaratings.com returned HTTP 503'),
    );

    const { kinds } = await night(LIST);

    expect(kinds).toEqual(['insert']);
    expect(warnings()).toHaveLength(1);
  });

  it('a platform with no number recorded has no rating page to read: a good night', async () => {
    const { kinds } = await night(LIST, { global_persons: { rows: [] } });

    expect(kinds).toEqual(['insert', 'delete']);
  });

  it('a list that cannot be stored deletes nothing', async () => {
    const { failure, kinds } = await night(LIST, {
      [SNAPSHOTS]: { error: { message: 'disk full' } },
    });

    expect(failure).toEqual(new Error('Failed to store HEMA Ratings snapshot: disk full'));
    expect(kinds).toEqual(['insert']);
  });
});
