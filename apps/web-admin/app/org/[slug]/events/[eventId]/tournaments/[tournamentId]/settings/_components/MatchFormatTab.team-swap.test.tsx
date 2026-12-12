import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { type } from '../../../../archived-page.fixtures';
import { button, EFFECTIVE_RULES } from '../page.fixtures';
import { control, openTab, rowOf, type OpenedTab } from '../page.rules.fixtures';

/**
 * The settings tab's swap rule (slice 3a, calls 3, 6 and 8; ruling 1288). Shown on a team
 * Tournament only. A Save sends what changed: a rule chosen from none whole, an edit of `every`
 * alone, "No swap rule" as null. A count change resets `every`, a "who" change keeps the count
 * legal. On a venues Tournament no points rule is offered, and a points rule the scoring refuses
 * is shown as it stands, with the reason, and nothing is sent until it is changed.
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

const POINTS_5 = { who: 'together', count: 'points', every: 5 } as const;
const SECONDS_30 = { who: 'together', count: 'seconds', every: 30 } as const;
const REASON =
  'A swap every N points cannot be played on a bout scored in venues. Choose exchanges or seconds, or no swap rule.';

/** A Tournament of `kind` whose rules in force (and start) hold `format`. */
function openOn(kind: 'team' | 'individual', format: Record<string, unknown> = {}) {
  // Two reads, as two JSON answers are: equal values, never the same object.
  const start = { ...EFFECTIVE_RULES.start, matchFormat: normalizeMatchFormatConfig(format) };
  return openTab('match-rules', {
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
/** The match format of save `n` as it goes on the wire (JSON: an undefined key is dropped). */
function sentFormat(n = 0): Record<string, unknown> | undefined {
  const body = JSON.parse(JSON.stringify(opened.saved[n] ?? {})) as {
    rulesetConfig?: { matchFormat?: Record<string, unknown> };
  };
  return body.rulesetConfig?.matchFormat;
}
const shows = (words: string) => document.body.textContent?.includes(words) ?? false;
const hasBox = () =>
  [...document.querySelectorAll('label')].some((l) => l.textContent === 'Who swaps');
const optionsOf = (text: string) =>
  [...(control(text) as HTMLSelectElement).options].filter((o) => !o.disabled).map((o) => o.value);

describe('an individual Tournament (call 8)', () => {
  it('shows no swap box, and its save sends no rule, a stored one included', async () => {
    opened = await openOn('individual', { teamSwap: SECONDS_30 });
    expect(hasBox()).toBe(false);

    await set('Point cap', '12');
    await save();

    expect(sentFormat()).toEqual({ pointCap: 12 });
  });

  it('with a stored points rule it may pick venues: no reason shown, the save sent', async () => {
    opened = await openOn('individual', { teamSwap: POINTS_5 });

    await set('Score by', 'venues');
    await save();

    expect(shows(REASON)).toBe(false);
    expect(sentFormat()).toEqual({ scoringUnit: 'venues' });
  });
});

describe('a team Tournament', () => {
  it('a rule chosen from none is sent whole', async () => {
    opened = await openOn('team');
    expect((control('Who swaps') as HTMLSelectElement).value).toBe('none');

    await set('Who swaps', 'together');
    await save();

    expect(sentFormat()).toEqual({ teamSwap: { who: 'together', count: 'seconds', every: 30 } });
  });

  it('an edit of "every" sends "every" alone', async () => {
    opened = await openOn('team', { teamSwap: SECONDS_30 });

    await set('Every', '45');
    await save();

    expect(sentFormat()).toEqual({ teamSwap: { every: 45 } });
  });

  it('"No swap rule" sends null', async () => {
    opened = await openOn('team', { teamSwap: SECONDS_30 });

    await set('Who swaps', 'none');
    await save();

    expect(sentFormat()).toEqual({ teamSwap: null });
  });

  it('an untouched save sends nothing', async () => {
    opened = await openOn('team', { teamSwap: SECONDS_30 });

    await save();

    expect(opened.saved).toEqual([]);
  });

  it('points every 60 changed to exchanges sends the count’s own "every" (3), inside 1-50', async () => {
    opened = await openOn('team', { teamSwap: { ...POINTS_5, every: 60 } });

    await set('Counted in', 'exchanges');
    await save();

    expect(sentFormat()).toEqual({ teamSwap: { count: 'exchanges', every: 3 } });
  });

  it('together on points changed to "One team at a time" sends a legal count and its "every"', async () => {
    opened = await openOn('team', { teamSwap: POINTS_5 });

    await set('Who swaps', 'alternating');
    await save();

    expect(sentFormat()).toEqual({
      teamSwap: { who: 'alternating', count: 'seconds', every: 30 },
    });
  });

  it('"One team at a time" offers exchanges and seconds only', async () => {
    opened = await openOn('team', { teamSwap: { ...SECONDS_30, who: 'alternating' } });

    expect(optionsOf('Counted in')).toEqual(['seconds', 'exchanges']);
    await set('Who swaps', 'together');
    expect(optionsOf('Counted in')).toEqual(['seconds', 'exchanges', 'points']);
  });

  it('bounds "every" by its count, and names the unit', async () => {
    opened = await openOn('team', { teamSwap: SECONDS_30 });
    const bounds = () => [
      control('Every').getAttribute('min'),
      control('Every').getAttribute('max'),
    ];

    expect(bounds()).toEqual(['5', '3600']);
    expect(rowOf('Every').textContent).toContain('seconds');
    await set('Counted in', 'exchanges');
    expect(bounds()).toEqual(['1', '50']);
    await set('Counted in', 'points');
    expect(bounds()).toEqual(['1', '100']);
  });

  it('badges a rule that differs from the start as one value; Reset puts the start back', async () => {
    opened = await openOn('team', { teamSwap: SECONDS_30 });
    /** The swap rule's own box: its badge and its Reset. */
    const box = () => control('Who swaps').closest('fieldset')!;
    expect(box().textContent).not.toContain('modified');

    await set('Every', '45');
    expect(box().textContent).toContain('modified');
    const reset = [...box().querySelectorAll('button')].find((b) => b.textContent === 'Reset');
    await act(async () => reset!.click());
    await save();

    expect(box().textContent).not.toContain('modified');
    expect(opened.saved).toEqual([]);
  });

  it('the start rule picked again after "No swap rule" is no change: no badge, nothing unsaved', async () => {
    opened = await openOn('team', { teamSwap: SECONDS_30 });
    const box = () => control('Who swaps').closest('fieldset')!;

    await set('Who swaps', 'none');
    await set('Who swaps', 'together');
    expect(box().textContent).not.toContain('modified');
    // Leaving the tab asks first only when it holds unsaved edits.
    await act(async () => button('Scoring pad').click());
    await opened.page.settle();

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it('holds Save while "Every" is outside its count’s bounds or not whole, the box kept', async () => {
    opened = await openOn('team', { teamSwap: SECONDS_30 });

    await set('Every', '4');
    expect(control('Every').value).toBe('4');
    expect(button('Save changes').disabled).toBe(true);
    await set('Counted in', 'exchanges');
    await set('Every', '2.5');
    expect(button('Save changes').disabled).toBe(true);
    await set('Every', '7');
    await save();

    expect(sentFormat()).toEqual({ teamSwap: { count: 'exchanges', every: 7 } });
  });
});

describe('a team Tournament scored in venues (ruling 1288)', () => {
  it('offers no points, and says why', async () => {
    opened = await openOn('team', { scoringUnit: 'venues', teamSwap: SECONDS_30 });

    expect(optionsOf('Counted in')).toEqual(['seconds', 'exchanges']);
    expect(shows(REASON)).toBe(true);
    // A screen reader on "Counted in" hears why points is missing.
    const why = control('Counted in').getAttribute('aria-describedby');
    expect(document.getElementById(why ?? '')?.textContent).toBe(REASON);
  });

  it('venues picked over a stored points rule: the reason, and nothing sent', async () => {
    opened = await openOn('team', { teamSwap: POINTS_5 });

    await set('Score by', 'venues');
    await save();

    expect(shows(REASON)).toBe(true);
    expect(button('Save changes').disabled).toBe(true);
    expect(opened.saved).toEqual([]);
  });
});

// Call 8, review pass 3: a points rule kept by a kind switch onto a venues Tournament.
describe('a team Tournament holding a rule the scoring refuses', () => {
  const REFUSED = { scoringUnit: 'venues', teamSwap: POINTS_5 };

  it('shows it as it stands, with the reason; Save waits', async () => {
    opened = await openOn('team', REFUSED);

    expect(shows('This rule cannot be played: Both teams together, every 5 points')).toBe(true);
    expect(shows(REASON)).toBe(true);
    expect((control('Counted in') as HTMLSelectElement).value).toBe('points');
    expect(button('Save changes').disabled).toBe(true);
  });

  it('"No swap rule" sends null', async () => {
    opened = await openOn('team', REFUSED);

    await set('Who swaps', 'none');
    await save();

    expect(sentFormat()).toEqual({ teamSwap: null });
  });

  it('"every 3 exchanges" sends what makes the stored rule that rule', async () => {
    opened = await openOn('team', REFUSED);

    await set('Counted in', 'exchanges');
    await save();

    const sent = sentFormat()?.['teamSwap'];
    expect(sent).toEqual({ count: 'exchanges', every: 3 });
    // The server merges the leaves onto the stored rule (`ruleset-move-config.ts`).
    expect({ ...POINTS_5, ...(sent as object) }).toEqual({
      who: 'together',
      count: 'exchanges',
      every: 3,
    });
  });
});
