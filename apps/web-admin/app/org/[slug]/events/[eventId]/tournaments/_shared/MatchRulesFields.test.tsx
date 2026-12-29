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
import { matchFormatBody, matchFormatForm } from './match-format-form';
import { patchOf } from './patch-of';
import { matchRulesHeld } from './MatchRulesFields';
import type { SwapRules } from './TeamSwapFields';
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
async function openStep(
  scoringUnit: 'points' | 'venues' = 'points',
  row: object = {},
  format: object = {},
) {
  const effectiveRules = {
    ...EFFECTIVE_RULES,
    matchFormat: normalizeMatchFormatConfig({
      ...{ scoringUnit, timeLimitsSeconds: { pool: 90 } },
      ...format,
    }),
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

/** The control a visible label names, and what a list offers. */
function control(name: string): HTMLSelectElement {
  const label = [...document.body.querySelectorAll('label')].find((l) => l.textContent === name);
  if (!label) throw new Error(`no field labelled "${name}"`);
  return document.getElementById(label.htmlFor) as HTMLSelectElement;
}
const optionsOf = (select: HTMLSelectElement) => [...select.options].map((o) => o.value);
const poolStep = () =>
  document.body.querySelector<HTMLSelectElement>('select[aria-label="Pools"]')!;

describe('Pools of different sizes (ruleset_grammar.hasPerBout)', () => {
  const LABEL = 'Compare pools of different sizes';
  const labels = () => [...document.body.querySelectorAll('label')].map((l) => l.textContent);

  it('shows the switch last in Scoring, off, on a ruleset that offers it', async () => {
    await openStep('points', { ruleset_grammar: { hasAfterblow: true, hasPerBout: true } });
    const box = control(LABEL) as unknown as HTMLInputElement;
    expect(box.checked).toBe(false);
    const legend = [...document.body.querySelectorAll('legend')].find(
      (l) => l.textContent === 'Scoring',
    )!;
    const scoring = legend.closest('fieldset')!;
    expect([...scoring.querySelectorAll('label')].at(-1)?.textContent).toBe(LABEL);
  });

  it('shows none on a ruleset that does not', async () => {
    await openStep('points', { ruleset_grammar: { hasAfterblow: true, hasPerBout: false } });
    expect(labels()).toContain('Point cap');
    expect(labels()).not.toContain(LABEL);
  });

  it('saves it beside the match format, and an untouched form sends nothing', () => {
    const form = matchFormatForm(EFFECTIVE_RULES);
    const before = matchFormatBody(form);
    expect(patchOf(before, matchFormatBody({ ...form, comparePerBout: true }))).toEqual({
      rulesetConfig: { comparePerBout: true },
    });
    expect(patchOf(before, matchFormatBody(form))).toBeNull();
  });
});

describe('a ruleset with no draws (ruleset_grammar.hasPoolDraws)', () => {
  const DOUBLES = 'Result at the doubles ceiling';
  const NO_DRAWS = { hasAfterblow: true, hasPoolDraws: false };
  const SUDDEN = { levelAtTime: { pool: [{ kind: 'sudden_death' }] } };
  const DRAWN = {
    levelAtTime: { pool: [{ kind: 'draw' }] },
    maxDoubleHitOutcome: 'result_stands',
  };

  it('offers no draw for a Pool bout, and one result of the doubles limit', async () => {
    await openStep('points', { ruleset_grammar: NO_DRAWS }, SUDDEN);
    expect(optionsOf(poolStep())).toEqual(['sudden_death', 'extra_time']);
    expect(optionsOf(control(DOUBLES))).toEqual(['double_loss_zero_scores']);
    expect(document.body.textContent).not.toContain('This ruleset has no draws.');
  });

  it('keeps a stored draw listed, and says what is wrong with each', async () => {
    await openStep('points', { ruleset_grammar: NO_DRAWS }, DRAWN);
    expect(poolStep().value).toBe('draw');
    expect(control(DOUBLES).value).toBe('result_stands');
    expect(document.body.textContent).toContain(
      'This ruleset has no draws. End with sudden death.',
    );
    expect(document.body.textContent).toContain(
      'This ruleset has no draws. Reaching the doubles limit is a loss for both.',
    );
  });

  it('offers them all on a ruleset that has draws', async () => {
    await openStep('points', { ruleset_grammar: { hasAfterblow: true } }, DRAWN);
    expect(optionsOf(poolStep())).toEqual(['draw', 'sudden_death', 'extra_time']);
    expect(optionsOf(control(DOUBLES))).toHaveLength(3);
    expect(document.body.textContent).not.toContain('This ruleset has no draws.');
  });

  it('holds the save while either draw is stored, on that ruleset only', () => {
    const held = (format: object, grammar: object) => {
      const matchFormat = normalizeMatchFormatConfig(format);
      const form = matchFormatForm({ ...EFFECTIVE_RULES, matchFormat });
      const row = { ...TOURNAMENT_ROW, ruleset_grammar: grammar };
      return matchRulesHeld({ row, form } as unknown as SwapRules);
    };
    const doubles = { ...SUDDEN, maxDoubleHitOutcome: 'draw_zero_scores' };
    expect(held(SUDDEN, NO_DRAWS)).toBe(false);
    expect(held({ levelAtTime: DRAWN.levelAtTime }, NO_DRAWS)).toBe(true);
    expect(held(doubles, NO_DRAWS)).toBe(true);
    expect(held(DRAWN, { hasAfterblow: true })).toBe(false);
  });
});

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
