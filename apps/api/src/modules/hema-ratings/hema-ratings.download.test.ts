import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchHemaRatingsDetailHtml, fetchHemaRatingsProfile } from './hema-ratings.service';

const PAGE = '<html><h2>Invented Fencer</h2></html>';
const answer = (body: string, status = 200) => {
  const fetchMock = vi.fn().mockImplementation(async () => new Response(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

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

  it('refuses an answer that is an error', async () => {
    answer('down', 503);
    await expect(fetchHemaRatingsDetailHtml('12')).rejects.toThrow('HTTP 503');
    await expect(fetchHemaRatingsProfile('12')).rejects.toThrow('HTTP 503');
  });
});
