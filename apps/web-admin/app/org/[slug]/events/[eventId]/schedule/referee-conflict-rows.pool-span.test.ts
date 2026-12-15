/**
 * A Fighter's Pool span on the live half, as the server's rule 8 has it (ruling 1139, call 20):
 * the person page's block (`blockSpans`) — a voided bout left out, no earlier than the end of a
 * Pool-phase bar it overlaps — while a Pool crew keeps the hull of every placed bout. Without
 * this the banner's live group and the server's group disagreed about the same duty.
 */
import { describe, expect, it } from 'vitest';
import { poolBarKey } from '@myclash/schedule-core';
import type { RefereeConflictMatch } from './referee-conflict-rows';
import { build, codesOf, denisIs, match, onBout, onPool } from './referee-conflict-rows.fixtures';

const at = (hhmm: string) => `2026-06-13T${hhmm}:00Z`;
const inPool1 = (id: string, hhmm: string, over: Partial<RefereeConflictMatch> = {}) =>
  match({ id, poolId: 'p1', poolName: 'Pool 1', scheduledAt: at(hhmm), ...over });
const elsewhere = (hhmm: string) =>
  match({ id: 'P2a', poolId: 'p2', poolName: 'Pool 2', scheduledAt: at(hhmm) });

describe('buildRefereeConflictRows — a Fighter’s Pool span', () => {
  it('leaves a voided bout out of the span, so a duty after the last live bout is fine', () => {
    // Denis fights P1a (13:00–13:05); P1b at 13:10 is voided. He referees P2a at 13:12.
    const args = (status: string) => ({
      matches: [inPool1('P1a', '13:00'), inPool1('P1b', '13:10', { status }), elsewhere('13:12')],
      assignments: [onBout('P2a')],
      registrations: [denisIs('reg-red-P1a')],
    });
    expect(codesOf(build(args('scheduled')))).toEqual([['own_pool_span']]);
    expect(build(args('voided'))).toEqual([]);
  });

  it('keeps the Pool for a Fighter whose every bout there is voided, with no span', () => {
    // His only bout P1a is voided; P1b (13:10) still runs. He referees P2a at 13:12.
    const pool = [inPool1('P1a', '13:00', { status: 'voided' }), inPool1('P1b', '13:10')];
    const registrations = [denisIs('reg-red-P1a')];
    expect(
      build({
        matches: [...pool, elsewhere('13:12')],
        assignments: [onBout('P2a')],
        registrations,
      }),
    ).toEqual([]);
    // Still his own Pool: crewing it is Discouraged.
    expect(codesOf(build({ matches: pool, assignments: [onPool('p1')], registrations }))).toEqual([
      ['own_pool'],
    ]);
  });

  it('stretches the span to the end of a Pool bar of its Tournament that it overlaps', () => {
    // Denis's Pool ends at 13:05; its bar runs 13:00–14:00. He referees P2a at 13:30.
    const args = {
      matches: [inPool1('P1a', '13:00'), elsewhere('13:30')],
      assignments: [onBout('P2a')],
      registrations: [denisIs('reg-red-P1a')],
    };
    const bar = { startMs: Date.parse(at('13:00')), endMs: Date.parse(at('14:00')) };
    expect(build(args)).toEqual([]);
    expect(
      codesOf(build({ ...args, poolBars: new Map([[poolBarKey('t-longsword', 1), [bar]]]) })),
    ).toEqual([['own_pool_span']]);
    // Another Tournament's bar is not this Pool's.
    expect(build({ ...args, poolBars: new Map([[poolBarKey('t-rapier', 1), [bar]]]) })).toEqual([]);
  });
});

describe('buildRefereeConflictRows — a Pool crew keeps its hull', () => {
  it('counts a voided bout in the hull of the Pool a referee crews', () => {
    // Denis crews Pool 1: P1a at 13:00, P1b at 13:10 voided. He fights P2a at 13:12.
    const rows = build({
      matches: [
        inPool1('P1a', '13:00'),
        inPool1('P1b', '13:10', { status: 'voided' }),
        elsewhere('13:12'),
      ],
      assignments: [onPool('p1')],
      registrations: [denisIs('reg-red-P2a')],
    });
    expect(codesOf(rows)).toEqual([['fights_overlap']]);
  });

  it('is not stretched by the Pool bar', () => {
    // Denis crews Pool 1 (13:00–13:05) under a bar to 14:00; he fights P2a at 13:30.
    const bar = { startMs: Date.parse(at('13:00')), endMs: Date.parse(at('14:00')) };
    const rows = build({
      matches: [inPool1('P1a', '13:00'), elsewhere('13:30')],
      assignments: [onPool('p1')],
      registrations: [denisIs('reg-red-P2a')],
      poolBars: new Map([[poolBarKey('t-longsword', 1), [bar]]]),
    });
    expect(rows).toEqual([]);
  });
});
