import { afterEach, describe, expect, it, vi } from 'vitest';
import { logReason, OwnWordsError } from '../../common/log-reason';
import {
  fetchHemaRatingsDetailHtml,
  fetchHemaRatingsProfile,
  HemaRatingsNoPageError,
} from './hema-ratings.service';

const PAGE = '<html><h2>Invented Fencer</h2></html>';
const answer = (body: string, status = 200) => {
  const fetchMock = vi.fn().mockImplementation(async () => new Response(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

/** A body sent piece by piece, each only when it is asked for. */
function inPieces(pieces: Uint8Array[]) {
  let sent = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const piece = pieces[sent];
      if (!piece) return controller.close();
      sent += 1;
      controller.enqueue(piece);
    },
    cancel() {
      cancelled = true;
    },
  });
  return { body, sent: () => sent, cancelled: () => cancelled };
}

describe('the download of a fighter page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives the page as it is, under our own name and with a time limit', async () => {
    const fetchMock = answer(PAGE);
    await expect(fetchHemaRatingsDetailHtml('12')).resolves.toBe(PAGE);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://hemaratings.com/fighters/details/12/',
      {
        headers: { 'User-Agent': expect.stringContaining('MyClash/'), Accept: 'text/html' },
        signal: expect.any(AbortSignal),
      },
    );
  });

  it('is the one the profile is read from', async () => {
    const fetchMock = answer(PAGE);
    await expect(fetchHemaRatingsProfile('12')).resolves.toMatchObject({
      id: '12',
      name: 'Invented Fencer',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses an answer that is an error, in words a log line may hold', async () => {
    answer('down', 503);
    const failure = await fetchHemaRatingsDetailHtml('12').catch((error: unknown) => error);
    expect(logReason(failure)).toBe('hemaratings.com returned HTTP 503');
    await expect(fetchHemaRatingsProfile('12')).rejects.toThrow('HTTP 503');
  });

  it('a number with no page is an error of its own, and the words of a log line do not change', async () => {
    answer('not found', 404);
    const failure = await fetchHemaRatingsDetailHtml('990001').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HemaRatingsNoPageError);
    expect(logReason(failure)).toBe('hemaratings.com returned HTTP 404');
    expect(String(failure)).not.toContain('990001');
    await expect(fetchHemaRatingsProfile('990001')).rejects.toThrow(
      'hemaratings.com returned HTTP 404',
    );

    answer('gone', 410);
    const other = await fetchHemaRatingsDetailHtml('990001').catch((error: unknown) => error);
    expect(other).not.toBeInstanceOf(HemaRatingsNoPageError);
  });

  it('reads the accents of a page that arrives in pieces', async () => {
    const [start, end] = [Buffer.from('Épée').subarray(0, 1), Buffer.from('Épée').subarray(1)];
    vi.stubGlobal('fetch', async () => new Response(inPieces([start, end]).body));
    await expect(fetchHemaRatingsDetailHtml('12')).resolves.toBe('Épée');
  });

  it('takes 10 MB, and stops at the first piece above it', async () => {
    const megabyte = new Uint8Array(1024 * 1024).fill(97);
    vi.stubGlobal('fetch', async () => new Response(inPieces(Array(10).fill(megabyte)).body));
    await expect(fetchHemaRatingsDetailHtml('12')).resolves.toHaveLength(10 * 1024 * 1024);

    const long = inPieces(Array(100).fill(megabyte));
    vi.stubGlobal('fetch', async () => new Response(long.body));
    const failure = await fetchHemaRatingsDetailHtml('12').catch((error: unknown) => error);
    expect(logReason(failure)).toBe('hemaratings.com sent a page above 10 MB');
    expect(long.sent()).toBeLessThan(15);
    expect(long.cancelled()).toBe(true);
  });

  it.each(['12/../../events/details/7', '12?x=1', 'abc', ''])(
    'asks for no page when the number is %j',
    async (id) => {
      const fetched = vi.fn();
      vi.stubGlobal('fetch', fetched);
      const failure = await fetchHemaRatingsDetailHtml(id).catch((error: unknown) => error);
      expect(failure).toEqual(new OwnWordsError('a HEMA Ratings number holds digits only'));
      expect(fetched).not.toHaveBeenCalled();
    },
  );
});
