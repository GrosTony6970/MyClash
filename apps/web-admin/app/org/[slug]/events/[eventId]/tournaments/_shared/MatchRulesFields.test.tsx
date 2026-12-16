import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import {
  EFFECTIVE_RULES,
  TOURNAMENT_READS,
  TOURNAMENT_ROW,
} from '../[tournamentId]/settings/page.fixtures';
import { rowOf } from '../[tournamentId]/settings/page.rules.fixtures';
import { Step3MatchRules } from '../new/_wizard/Step3MatchRules';

/**
 * The Match rules form, one owner for the wizard and the settings tab (wizard plan, B5, B6, D20),
 * opened here through the wizard's step: its sections in order, the per-phase settings as one
 * table, and the "modified" badge the wizard's own copy never showed.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => new URLSearchParams('id=t-1&step=3'),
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

let page: OpenedPage;
afterEach(() => page.unmount());

/** The step, with the ruleset starting the Pools at 120 s while 90 s is in force. */
async function openStep(scoringUnit: 'points' | 'venues' = 'points', row: object = {}) {
  const effectiveRules = {
    ...EFFECTIVE_RULES,
    matchFormat: normalizeMatchFormatConfig({ scoringUnit, timeLimitsSeconds: { pool: 90 } }),
    start: {
      ...EFFECTIVE_RULES.start,
      matchFormat: normalizeMatchFormatConfig({ timeLimitsSeconds: { pool: 120 } }),
    },
  };
  page = await openEventPage(
    <Step3MatchRules
      tournamentId="t-1"
      onFinish={async () => {}}
      onBack={() => {}}
      readOnly={false}
    />,
    {
      ...TOURNAMENT_READS,
      '/api/v1/tournaments/t-1': { ...TOURNAMENT_ROW, ...row, effectiveRules },
    },
  );
}

const grid = () => document.body.querySelector('table')!;
const columns = () =>
  [...grid().querySelectorAll('thead th')].map((th) => th.textContent?.trim() ?? '');
const rows = () =>
  [...grid().querySelectorAll('tbody th[scope="row"] > span:first-child')].map(
    (span) => span.textContent ?? '',
  );

/** The phase column and the row a control sits in, by the full name its hidden label keeps. */
function placeOf(name: string): [string, string] {
  const label = [...grid().querySelectorAll('label')].find((l) => l.textContent === name);
  if (!label) throw new Error(`no cell labelled "${name}"`);
  const cell = label.closest('td')!;
  const column = columns()[[...cell.parentElement!.children].indexOf(cell) - 1]!;
  const row = cell.parentElement!.querySelector('th span')!.textContent!;
  return [row, column];
}

describe('the Match rules form', () => {
  it('comes in sections: Scoring, Clock, Per phase, Doubles and afterblow', async () => {
    await openStep();
    const legends = [...document.body.querySelectorAll('legend')].map((l) => l.textContent);
    expect(legends).toEqual(['Scoring', 'Clock', 'Per phase', 'Doubles and afterblow']);
  });

  it('holds the per-phase settings in one table: a column per phase, a row per setting', async () => {
    await openStep();
    expect(grid().querySelector('caption')?.textContent).toBe('Settings per phase');
    expect(columns()).toEqual(['Pools', 'Bracket', 'Finals']);
    expect(rows()).toEqual(['Match time', 'Rounds']);
    expect(placeOf('Pool match time')).toEqual(['Match time', 'Pools']);
    expect(placeOf('Finals best-of')).toEqual(['Rounds', 'Finals']);
  });

  // S3, Task 10: a column per phase the format uses; a Swiss round plays by the Pools' rules.
  it.each([
    ['bracket-only', ['Bracket', 'Finals']],
    ['pools-only', ['Pools']],
    ['swiss-single', ['Pools', 'Bracket', 'Finals']],
  ] as const)('shows the columns of a "%s" format', async (card, shown) => {
    await openStep('points', { format_json: withCard(DEFAULT_FORMAT, card) });
    expect(columns()).toEqual(shown);
  });

  it('adds the won venues row in venues mode', async () => {
    await openStep('venues');
    expect(rows()).toEqual(['Match time', 'Rounds', 'Won venues per round']);
    expect(placeOf('Bracket won venues per round')).toEqual(['Won venues per round', 'Bracket']);
  });

  it('badges a value the ruleset does not start from, in the wizard too', async () => {
    await openStep();
    expect(rowOf('Pool match time').textContent).toContain('modified');
    expect(rowOf('Bracket match time').textContent).not.toContain('modified');
  });
});
