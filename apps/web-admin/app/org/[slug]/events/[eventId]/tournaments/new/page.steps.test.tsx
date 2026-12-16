import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import {
  FAILED_READ,
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from '../../archived-page.fixtures';
import {
  EFFECTIVE_RULES,
  TOURNAMENT_READS,
  TOURNAMENT_ROW,
  button,
  isClosed,
} from '../[tournamentId]/settings/page.fixtures';
import { control } from '../[tournamentId]/settings/page.rules.fixtures';
import NewTournamentPage from './page';

/**
 * The wizard's Format and Match rules steps (wizard plan, decisions 6, 20; A1, A2, D17). Format
 * saves the venues with its Next. Match rules reads the rules in force (`effectiveRules`) and holds
 * no default of its own (rulings 43, 46); its ruleset applies at once, and asks first when the
 * fields below it hold an edit. Every case holds a MARKER no start value holds.
 */
const STEP = vi.hoisted(() => ({ n: 2 }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => new URLSearchParams(`id=t-1&step=${STEP.n}`),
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

const TOURNAMENT = '/api/v1/tournaments/t-1';
const PHASE_VENUES = `${TOURNAMENT}/phase-venues`;
/** S3: two rounds are a card; the rounds line is Custom's alone. */
const TWO_ROUNDS = 'Two pool rounds, then single elimination';
const withCap = (pointCap: number, row: object = {}) => ({
  ...TOURNAMENT_ROW,
  ...row,
  effectiveRules: { ...EFFECTIVE_RULES, matchFormat: normalizeMatchFormatConfig({ pointCap }) },
});

let page: OpenedPage;
afterEach(() => page.unmount());

async function openStep(
  step: number,
  reads: Record<string, unknown> = {},
  taken: Record<string, unknown> = { [`PATCH ${TOURNAMENT}`]: {}, [`PUT ${PHASE_VENUES}`]: {} },
) {
  STEP.n = step;
  page = await openEventPage(
    <NewTournamentPage />,
    { ...TOURNAMENT_READS, [TOURNAMENT]: withCap(7), ...reads },
    taken,
  );
}
/** Each save the wizard sent, in order: its method, and its body. */
const saves = () =>
  vi
    .mocked(apiRequest)
    .mock.calls.filter(([, , init]) => init?.method)
    .map(([, , init]) => [init!.method, init!.body]);
const current = () => document.body.querySelector('[aria-current="step"]')?.textContent;
const dialog = () => document.body.querySelector('[role="dialog"]');
const text = () => document.body.textContent ?? '';
const set = (label: string, value: string) => act(async () => type(control(label), value));
async function tap(label: string) {
  await act(async () => button(label).click());
  await page.settle();
}
async function tapInDialog(label: string) {
  const found = [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!;
  await act(async () => found.click());
  await page.settle();
}

describe('the steps of the wizard', () => {
  it('are the first three settings tabs, and a passed one opens again', async () => {
    await openStep(3);
    const names = [...document.body.querySelectorAll('main > ol button')].map((b) => b.textContent);
    expect(names).toEqual(['1/3Tournament', '2/3Format', '3/3Match rules']);
    expect(current()).toBe('3/3Match rules');
    await tap('2/3Format');
    expect(current()).toBe('2/3Format');
  });
});

describe('the Format step', () => {
  it('Next saves a venue picked, then the step, and opens Match rules', async () => {
    await openStep(2);
    expect(text()).not.toContain('Move pool matches now');
    await set('Bracket venue', 'v-2');
    await tap('Next');
    expect(saves()).toEqual([
      ['PUT', { pools: [{ round: 1, venueId: 'v-1' }], swiss: 'v-1', bracket: 'v-2' }],
      ['PATCH', { wizardStep: 2 }],
    ]);
    expect(current()).toBe('3/3Match rules');
  });

  it('an untouched Next sends the step alone', async () => {
    await openStep(2);
    await tap('Next');
    expect(saves()).toEqual([['PATCH', { wizardStep: 2 }]]);
  });

  it('a refused venue save stays on the step, and records nothing', async () => {
    await openStep(2, {}, { [`PATCH ${TOURNAMENT}`]: {}, [`PUT ${PHASE_VENUES}`]: LOST });
    await set('Bracket venue', 'v-2');
    await tap('Next');
    expect(saves().map(([method]) => method)).toEqual(['PUT']);
    expect(current()).toBe('2/3Format');
  });

  it('with no venue on the Event goes on', async () => {
    await openStep(2, { '/api/v1/events/ev1/venues': [], [PHASE_VENUES]: {} });
    expect(text()).toContain('No venues are linked to this event yet.');
    await tap('Next');
    expect(saves()).toEqual([['PATCH', { wizardStep: 2 }]]);
  });

  it('Next saves the format, then the venues, then the step (S2 part 2)', async () => {
    await openStep(2);
    await act(async () => (control(TWO_ROUNDS) as HTMLInputElement).click());
    await set('Fighters who go on', '24');
    await set('Pools venue, round 2', 'v-2');
    await tap('Next');
    expect(saves()).toEqual([
      [
        'PATCH',
        {
          format: {
            ...DEFAULT_FORMAT,
            poolRounds: 2,
            cuts: [{ goOn: 24, by: 'overall', tiers: null }],
            ranking: 'last-round',
          },
        },
      ],
      [
        'PUT',
        {
          pools: [
            { round: 1, venueId: 'v-1' },
            { round: 2, venueId: 'v-2' },
          ],
          swiss: 'v-1',
          bracket: 'v-1',
        },
      ],
      ['PATCH', { wizardStep: 2 }],
    ]);
    expect(current()).toBe('3/3Match rules');
  });

  it('a refused format stops Next: no venue, no step', async () => {
    const served = { [`PUT ${PHASE_VENUES}`]: {} };
    await openStep(2, {}, { [`PATCH ${TOURNAMENT}`]: LOST, ...served });
    await act(async () => (control(TWO_ROUNDS) as HTMLInputElement).click());
    await tap('Next');
    expect(saves().map(([method]) => method)).toEqual(['PATCH']);
    expect(current()).toBe('2/3Format');
  });
});
const LOST = refused({ ok: false, kind: 'network' } as never);

describe('the Match rules step', () => {
  it('shows the rules in force, and an untouched Finish sends only the step', async () => {
    await openStep(3);
    expect(control('Point cap').value).toBe('7');
    expect(text()).not.toContain('Forfeits and black cards');
    await tap('Finish');
    expect(saves()).toEqual([['PATCH', { wizardStep: 3 }]]);
  });

  it('Finish sends the penalty list and the match rules changed, with the step', async () => {
    await openStep(3);
    await set('Point cap', '9');
    await set('Penalty ruleset', 'pr-2');
    await tap('Finish');
    expect(saves()).toEqual([
      [
        'PATCH',
        {
          rulesetConfig: { matchFormat: { pointCap: 9 } },
          penaltyRulesetId: 'pr-2',
          wizardStep: 3,
        },
      ],
    ]);
  });

  it('scores by venues, and offers no unit on a ruleset without venues', async () => {
    await openStep(3);
    await set('Score by', 'venues');
    expect(control('Pool won venues per round')).not.toBeNull();
    expect(text()).not.toContain('Point cap');
    page.unmount();

    const grammar = { hasAfterblow: false, hasMaxDoubles: false, hasVenues: false };
    await openStep(3, { [TOURNAMENT]: withCap(7, { ruleset_grammar: grammar }) });
    expect(control('Point cap')).not.toBeNull();
    expect(text()).not.toContain('Score by');
  });

  it('shows a best-of beyond 7 as itself', async () => {
    const matchFormat = normalizeMatchFormatConfig({ bestOf: { finals: 9 } });
    const row = { ...TOURNAMENT_ROW, effectiveRules: { ...EFFECTIVE_RULES, matchFormat } };
    await openStep(3, { [TOURNAMENT]: row });
    const finals = [...document.body.querySelectorAll('select')].find(
      (s) => s.selectedOptions[0]?.textContent === 'Best of 9',
    )!;
    // Picked away and back: the 9 read stays a choice, so the step sends nothing new.
    await act(async () => type(finals, '1'));
    await act(async () => type(finals, '9'));
    await tap('Finish');
    expect(saves()).toEqual([['PATCH', { wizardStep: 3 }]]);
  });

  it('shows the error, a Retry and a closed Finish when the rules cannot be read', async () => {
    let failing = true;
    await openStep(3, { [TOURNAMENT]: () => (failing ? FAILED_READ : withCap(7)) });
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not load the rules',
    );
    expect(isClosed(button('Finish'))).toBe(true);
    failing = false;
    await tap('Retry');
    expect(control('Point cap').value).toBe('7');
    expect(isClosed(button('Finish'))).toBe(false);
  });
});

describe('the ruleset of the Match rules step', () => {
  const MOVE = { rulesetCode: 'Generic_PointsCap', rulesetVersion: '1.0.0' };
  const TARGET = 'Generic_PointsCap:1.0.0';
  /** The Tournament as the server stores it: the move writes the new pair and its own cap. */
  let row: object;
  const open = (answer: unknown = undefined) => {
    row = withCap(7);
    return openStep(
      3,
      { [TOURNAMENT]: () => row },
      {
        [`PATCH ${TOURNAMENT}`]: () => {
          if (answer) return answer;
          row = withCap(15, { ruleset_code: 'Generic_PointsCap' });
          return row;
        },
      },
    );
  };

  it('applies at once, and the match rules shown are the new ones', async () => {
    await open();
    await set('Ruleset', TARGET);
    await page.settle();
    expect(dialog()).toBeNull();
    expect(saves()).toEqual([['PATCH', MOVE]]);
    expect(control('Ruleset').value).toBe(TARGET);
    expect(control('Point cap').value).toBe('15');
  });

  it('asks first when a field below was changed: "Keep editing" leaves both as they were', async () => {
    await open();
    await set('Point cap', '9');
    await set('Ruleset', TARGET);
    expect(dialog()?.textContent).toContain('Your changes that are not saved are lost.');
    await tapInDialog('Keep editing');
    expect(saves()).toEqual([]);
    expect(control('Ruleset').value).toBe('TF_v1:1.0.0');
    expect(control('Point cap').value).toBe('9');

    await set('Ruleset', TARGET);
    await tapInDialog('Change ruleset');
    expect(saves()).toEqual([['PATCH', MOVE]]);
    expect(control('Point cap').value).toBe('15');
  });

  it('is still offered when the rules cannot be read, and repairs them', async () => {
    await open();
    page.unmount();
    row = { ...TOURNAMENT_ROW, effectiveRules: null };
    await openStep(
      3,
      { [TOURNAMENT]: () => row },
      {
        [`PATCH ${TOURNAMENT}`]: () => {
          row = withCap(15, { ruleset_code: 'Generic_PointsCap' });
          return row;
        },
      },
    );
    expect(text()).toContain('Pick another ruleset above to repair them.');
    expect(isClosed(button('Finish'))).toBe(true);
    await set('Ruleset', TARGET);
    await page.settle();
    expect(control('Point cap').value).toBe('15');
    expect(isClosed(button('Finish'))).toBe(false);
  });

  it('closes the fields while the move is out', async () => {
    let land!: () => void;
    const held = new Promise<void>((resolve) => (land = resolve));
    await open(held.then(() => ({})));
    await set('Ruleset', TARGET);
    expect(isClosed(control('Point cap'))).toBe(true);
    await act(async () => land());
    await page.settle();
    expect(isClosed(control('Point cap'))).toBe(false);
  });

  it('of a started Tournament links to its settings, where the change is confirmed', async () => {
    await open(
      refused({
        ok: false,
        kind: 'unauthenticated',
        status: 403,
        detail: 'An English sentence.',
        code: 'rules_change_needs_audit',
        details: { changes: [], fighters: [] },
      } as never),
    );
    await set('Ruleset', TARGET);
    await page.settle();
    const link = [...document.body.querySelectorAll('a')].find((a) =>
      a.getAttribute('href')?.includes('/settings'),
    );
    expect(link?.getAttribute('href')).toBe(
      '/org/org/events/ev1/tournaments/t-1/settings#match-rules',
    );
    expect(control('Ruleset').value).toBe('TF_v1:1.0.0');
  });
});

describe('a change of the Match rules step the server refuses', () => {
  const refusedWith = (code: string) => ({
    [`PATCH ${TOURNAMENT}`]: refused({
      ok: false,
      kind: 'unauthenticated',
      status: 403,
      detail: 'An English sentence.',
      code,
      details: { changes: [], fighters: [] },
    } as never),
  });

  it('for want of the audit says so inline, with a link to the settings (ruling 168)', async () => {
    await openStep(3, {}, refusedWith('rules_change_needs_audit'));
    await tap('Finish');
    expect(text()).toContain('This change needs a reason and your confirmation.');
    expect(text()).not.toContain('An English sentence.');
    expect(document.body.querySelector('a[href$="/t-1/settings#match-rules"]')).not.toBeNull();
  });

  it('for a locked card pin says its own words, with no link', async () => {
    await openStep(3, {}, refusedWith('card_change_locked'));
    await tap('Finish');
    expect(text()).toContain('its card rules are locked');
    expect(document.body.querySelector('a[href*="/settings"]')).toBeNull();
  });
});
