import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeptAnswers } from './kept-answers';

/** One read answers all who ask, for a time, and never an answer that is not worth keeping. */

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const counted = () => {
  let n = 0;
  return vi.fn(async () => (n += 1));
};

describe('KeptAnswers', () => {
  it('two who ask at once share one read, and so does one who asks within the time', async () => {
    const kept = new KeptAnswers<number>(1000, 10);
    const read = counted();
    expect(await Promise.all([kept.ask('a', read), kept.ask('a', read)])).toEqual([1, 1]);
    vi.advanceTimersByTime(999);
    expect(await kept.ask('a', read)).toBe(1);
    vi.advanceTimersByTime(1);
    expect(await kept.ask('a', read)).toBe(2);
  });

  it('the time starts when the answer is there, not when it is asked', async () => {
    const kept = new KeptAnswers<number>(1000, 10);
    const read = vi.fn(() => new Promise<number>((done) => setTimeout(() => done(1), 5000)));
    const first = kept.ask('a', read);
    await vi.advanceTimersByTimeAsync(4000);
    void kept.ask('a', read);
    await vi.advanceTimersByTimeAsync(1000);
    await first;
    vi.advanceTimersByTime(999);
    void kept.ask('a', read);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('another key is another read', async () => {
    const kept = new KeptAnswers<number>(1000, 10);
    const read = counted();
    expect([await kept.ask('a', read), await kept.ask('b', read)]).toEqual([1, 2]);
  });

  it('does not keep a failure, nor an answer that is not worth it', async () => {
    const kept = new KeptAnswers<number>(1000, 10);
    await expect(kept.ask('a', () => Promise.reject(new Error('lost')))).rejects.toThrow('lost');
    const read = counted();
    const fromTwo = (answer: number) => answer > 1;
    expect(await kept.ask('a', read, fromTwo)).toBe(1);
    expect(await kept.ask('a', read, fromTwo)).toBe(2);
    expect(await kept.ask('a', read, fromTwo)).toBe(2);
  });

  it('holds no more than its most: the oldest goes', async () => {
    const kept = new KeptAnswers<number>(1000, 2);
    const read = counted();
    for (const key of ['a', 'b', 'c']) await kept.ask(key, read);
    expect([await kept.ask('b', read), await kept.ask('c', read)]).toEqual([2, 3]);
    expect(await kept.ask('a', read)).toBe(4);
  });
});
