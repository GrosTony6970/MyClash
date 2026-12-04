import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { type } from '../../../../archived-page.fixtures';
import { button, EFFECTIVE_RULES } from '../page.fixtures';
import { control, openTab, type OpenedTab } from '../page.rules.fixtures';

/**
 * The settings tab and survivor (slice 3b, S4; rulings 1231, 1286). On a team Tournament the cap
 * is hidden while the rest of the format plays survivor; a cap still in force is never hidden: a
 * survivor rule the scoring refuses (kept by a kind switch onto a score counting down) shows its
 * cap and the reason, and Save waits. An individual Tournament shows its cap and sends (call 8).
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1', tournamentId: 't-1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/t-1/settings',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let opened: OpenedTab;
afterEach(() => opened.page.unmount());

const SURVIVOR = { count: 'points', every: 5, who: 'own' } as const;
const UNPLAYABLE = 'This rule cannot be played: Each team on its own, 5 points';

/** A Tournament of `kind` whose rules in force (and start) hold `format`. */
function openOn(kind: 'team' | 'individual', format: Record<string, unknown>) {
  const start = { ...EFFECTIVE_RULES.start, matchFormat: normalizeMatchFormatConfig(format) };
  return openTab('match-format', {
    row: { entrant_kind: kind },
    effectiveRules: { matchFormat: normalizeMatchFormatConfig(format), start },
  });
}

async function set(text: string, value: string) {
  await act(async () => type(control(text), value));
}
async function save() {
  await act(async () => button('Save changes').click());
  await opened.page.settle();
}
const sentFormat = () =>
  (
    JSON.parse(JSON.stringify(opened.saved[0] ?? {})) as {
      rulesetConfig?: { matchFormat?: Record<string, unknown> };
    }
  ).rulesetConfig?.matchFormat;
const shows = (words: string) => document.body.textContent?.includes(words) ?? false;
const hasCap = () =>
  [...document.querySelectorAll('label')].some((l) => l.textContent?.startsWith('Point cap'));

describe('a team Tournament holding survivor', () => {
  it('hides the cap', async () => {
    opened = await openOn('team', { teamSwap: SURVIVOR });

    expect(hasCap()).toBe(false);
    expect(shows(UNPLAYABLE)).toBe(false);
  });

  it('venues picked: the reason, the cap stays hidden by venues, and nothing is sent', async () => {
    opened = await openOn('team', { teamSwap: SURVIVOR });

    await set('Score by', 'venues');
    await save();

    expect(shows(UNPLAYABLE)).toBe(true);
    expect(shows('counts the points each fighter takes')).toBe(true);
    expect(button('Save changes').disabled).toBe(true);
    expect(opened.saved).toEqual([]);
  });

  it('with a score counting down (kept by a kind switch): its cap and the reason; Save waits', async () => {
    opened = await openOn('team', {
      teamSwap: SURVIVOR,
      scoringDirection: 'reverse_zero_loses',
    });

    expect(hasCap()).toBe(true);
    expect(shows(UNPLAYABLE)).toBe(true);
    expect(shows('cannot be played on a score that counts down')).toBe(true);
    expect(button('Save changes').disabled).toBe(true);
  });

  it('with best-of 3 in the Swiss phase no screen shows: its cap and the reason; Save waits', async () => {
    opened = await openOn('team', { teamSwap: SURVIVOR, bestOf: { swiss: 3 } });

    expect(hasCap()).toBe(true);
    expect(shows(UNPLAYABLE)).toBe(true);
    expect(shows('plays one round per bout')).toBe(true);
    expect(button('Save changes').disabled).toBe(true);
  });
});

describe("an individual Tournament holding a club's survivor rule (call 8)", () => {
  it('shows its cap and sends a score counting down', async () => {
    opened = await openOn('individual', { teamSwap: SURVIVOR });
    expect(hasCap()).toBe(true);

    await set('Scoring direction', 'reverse_zero_loses');
    await save();

    expect(shows(UNPLAYABLE)).toBe(false);
    expect(sentFormat()).toEqual({ scoringDirection: 'reverse_zero_loses' });
  });
});
