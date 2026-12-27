/**
 * Answers kept in memory for a time, each by its key, so that all who ask share one read.
 *
 * The promise is kept, not the value: two who ask at the same moment wait for the same read. The time
 * starts when the answer is there. A read that fails is not kept, nor an answer the caller says is not
 * worth it: the next who asks reads again. Past `most` answers the oldest goes, so the memory is bounded
 * whatever is asked. There is no timer: each ask first drops what is out of time.
 *
 * A key is made of what the database returned, never of what a request typed: one uuid has thousands of
 * spellings.
 */
export class KeptAnswers<T> {
  private readonly kept = new Map<string, { answer: Promise<T>; until: number }>();

  constructor(
    private readonly ms: number,
    private readonly most: number,
  ) {}

  ask(
    key: string,
    read: () => Promise<T>,
    worthKeeping: (answer: T) => boolean = () => true,
  ): Promise<T> {
    const now = Date.now();
    for (const [old, { until }] of this.kept) if (until <= now) this.kept.delete(old);
    const held = this.kept.get(key);
    if (held) return held.answer;

    const entry = { answer: read(), until: Infinity };
    this.kept.set(key, entry);
    entry.answer.then(
      (answer) => (entry.until = worthKeeping(answer) ? Date.now() + this.ms : 0),
      () => (entry.until = 0),
    );
    // A Map walks its keys in the order they were set: the first is the oldest.
    const [oldest] = this.kept.keys();
    if (this.kept.size > this.most && oldest !== undefined) this.kept.delete(oldest);
    return entry.answer;
  }
}
