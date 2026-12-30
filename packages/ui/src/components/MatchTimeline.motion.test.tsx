import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import type * as Hooks from '../motion/hooks';
import { buildUnifiedTimeline } from '../utils/exchange-timeline';
import { MatchTimeline, type MatchTimelineScale } from './MatchTimeline';

/**
 * A new Exchange enters on the TV and on the page, never on the pad (call E). Which row is new is
 * `arrivals.ts`'s rule, and tested there. Here `everyRowIsNew` stands in for it, so the pad's case
 * can go red: without it no row of a first render is ever new.
 */
const hook = vi.hoisted(() => ({ everyRowIsNew: false }));
vi.mock('../motion/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof Hooks>();
  const useArrivals: typeof actual.useArrivals = (input) => {
    const fresh = actual.useArrivals(input);
    return hook.everyRowIsNew ? new Set(input.ids) : fresh;
  };
  return { ...actual, useArrivals };
});

afterEach(() => {
  hook.everyRowIsNew = false;
});

const t = (key: string) => key;
const events = buildUnifiedTimeline({
  corrections: [],
  exchanges: [1, 2].map((sequence) => ({
    id: `hit-${sequence}`,
    sequence,
    type: 'clean' as const,
    voided: false,
    occurredAt: `2027-06-21T10:0${sequence}:00.000Z`,
    clockTimeMs: sequence * 5_000,
    scoringSide: 'red' as const,
    scoreDelta: 1,
  })),
  penalties: [],
  protests: [],
  redName: 'Ada Lovelace',
  blueName: 'Mary Somerville',
  redSideId: 'reg-ada',
  blueSideId: 'reg-mary',
  t,
  config: DEFAULT_SCORING_CONFIG,
});

/** How many rows enter. */
const entering = (scale: MatchTimelineScale) =>
  renderToStaticMarkup(
    <MatchTimeline
      events={events}
      scale={scale}
      identity="bout-1"
      armed
      redColour={null}
      blueColour={null}
      t={t}
    />,
  ).split('motion-enter').length - 1;

describe('MatchTimeline — a new row', () => {
  it('no row enters at first render', () => {
    expect(entering('page')).toBe(0);
    expect(entering('tv')).toBe(0);
  });

  it('a new row enters on the page and on the TV', () => {
    hook.everyRowIsNew = true;
    expect(entering('page')).toBe(2);
    expect(entering('tv')).toBe(2);
  });

  it('a new row never enters on the pad (call E)', () => {
    hook.everyRowIsNew = true;
    expect(entering('compact')).toBe(0);
  });
});
