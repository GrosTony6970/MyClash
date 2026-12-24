'use client';

import { useEffect, useState } from 'react';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { HeadToHeadBlock } from '@/components/HeadToHead';
import { getPublicApiUrl } from '@/lib/api-url';
import { boutHeadToHeadPath, readHeadToHead } from '@/lib/head-to-head';
import { pairOf, resultOf } from './head-to-head-read';
import type { MatchRow } from './match-row';

/**
 * "Have these two met before?", last on a bout's page (rulings 1740, 1741). The server page hands
 * down its read. It is read once more when the bout ends, is corrected, reopened or voided while the
 * page is open, so the count never leaves out a public bout shown above it, and when a side changes (a
 * semi-final gives its winner, a fighter is replaced).
 *
 * The race: a change while a read is out. The answer is kept with the pair and the result it was
 * asked for, and only the last question's answer is taken. While the new one is on its way the old
 * answer stays for the same pair, and is gone at once for another. A failed read shows no block
 * until the next change or a reload (logged by `readHeadToHead`).
 *
 * Every page open on a bout asks in the instant it ends: the API answers them all with one read.
 */
export function BoutHeadToHead({
  matchId,
  match,
  initial,
  returnTo,
}: {
  matchId: string;
  match: MatchRow;
  /** The server page's read; null when it failed, or the bout has no two fighters. */
  initial: HeadToHead | null;
  /** This bout's own address: where a listed bout comes back to. */
  returnTo: string;
}) {
  const pair = pairOf(match);
  const result = resultOf(match);
  const [read, setRead] = useState({ pair, result, answer: initial });
  const samePair = read.pair === pair;
  const upToDate = samePair && read.result === result;

  useEffect(() => {
    if (upToDate || pair === null) return;
    let wanted = true;
    void readHeadToHead(getPublicApiUrl(), boutHeadToHeadPath(matchId)).then((answer) => {
      if (wanted) setRead({ pair, result, answer });
    });
    return () => {
      wanted = false;
    };
  }, [matchId, pair, result, upToDate]);

  if (!samePair || !read.answer?.shown) return null;
  return (
    <section
      data-testid="head-to-head"
      className="mt-4 rounded-xl border border-border bg-surface p-4 shadow-sm"
    >
      <HeadToHeadBlock answer={read.answer} returnTo={returnTo} thisBoutId={matchId} />
    </section>
  );
}
