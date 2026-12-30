import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { type } from '../../../archived-page.fixtures';
import { button, EFFECTIVE_RULES } from './page.fixtures';
import { control, openTab, type OpenedTab } from './page.rules.fixtures';

/**
 * The Scoring pad tab (wizard plan, C9, B7): a sample of the pad that follows the form, an "On pad"
 * column whose boxes have a name, and the afterblow mode said above the afterblow buttons with the
 * way to the tab that sets it. Each label is a MARKER the start values do not hold.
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

const SCORING = {
  ...EFFECTIVE_RULES.scoring,
  buttons: {
    clean: [
      { label: 'Head', value: 3, visible: true },
      { label: 'Hand', value: 1, visible: false },
    ],
    afterblow: [
      { label: 'Trade', defenderLabel: 'Back', attackerPts: 2, defenderPts: 1, visible: true },
    ],
  },
};
const open = (afterblowMode: 'full' | 'deductive' = 'full') =>
  openTab('scoring-pad', { effectiveRules: { scoring: { ...SCORING, afterblowMode } } });

const sample = () => document.body.querySelector('aside')!;
/** The control of that accessible name, one and only one. */
function named(label: string): HTMLInputElement {
  const found = document.body.querySelectorAll<HTMLInputElement>(`input[aria-label="${label}"]`);
  expect(found, `controls named "${label}"`).toHaveLength(1);
  return found[0]!;
}
const question = () => document.body.querySelector('[role="dialog"]');
async function tap(label: string) {
  await act(async () => button(label).click());
  await opened.page.settle();
}

describe('the sample of the Scoring pad tab', () => {
  it('shows the visible buttons, the sides by name and the logo, and follows the form', async () => {
    opened = await open();
    expect(sample().textContent).toContain('Fighter 1');
    expect(sample().textContent).toContain('Head +3');
    expect(sample().textContent).toContain('Trade / Back 2-1');
    expect(sample().textContent).not.toContain('Hand');
    expect(sample().querySelector('img')?.getAttribute('src')).toBe('http://img.test/logo.png');

    // Hand is button 2: shown on the pad, it joins the sample before any Save.
    await act(async () => named('Button 2: On pad').click());
    expect(sample().textContent).toContain('Hand +1');
    expect(opened.saved).toEqual([]);
  });
});

describe('the buttons of the Scoring pad tab', () => {
  it('names the "On pad" column, each box and each number, by the button’s place', async () => {
    opened = await open();
    const headers = [...document.body.querySelectorAll('fieldset span')].map((s) => s.textContent);
    // One column in each list, the clean buttons and the afterblow ones.
    expect(headers.filter((h) => h === 'On pad')).toHaveLength(2);
    expect(named('Button 2: Point value').value).toBe('1');
    expect(named('Button 2: On pad').checked).toBe(false);
    expect(named('Button 1: Attacker point').value).toBe('2');
    expect(named('Button 1: Defender point').value).toBe('1');
    expect(named('Button 1: Afterblow target').value).toBe('Back');
  });

  it('saves the names of both targets of an afterblow', async () => {
    opened = await open();
    await act(async () => type(named('Button 1: Afterblow target'), 'Limb'));
    await tap('Save changes');
    const sent = opened.saved.at(-1) as {
      scoringConfig: { buttons: { afterblow: Array<{ label: string; defenderLabel: string }> } };
    };
    expect(sent.scoringConfig.buttons.afterblow).toMatchObject([
      { label: 'Trade', defenderLabel: 'Limb' },
    ]);
  });

  it('changes, adds and removes a button of one list only, and sends that list whole', async () => {
    opened = await open();
    await act(async () => type(named('Button 1: Defender point'), '5'));
    await tap('Save changes');
    expect(opened.saved.at(-1)).toEqual({
      scoringConfig: {
        buttons: {
          afterblow: [
            {
              label: 'Trade',
              defenderLabel: 'Back',
              attackerPts: 2,
              defenderPts: 5,
              visible: true,
            },
          ],
        },
      },
    });

    await tap('+ Add clean button');
    expect(named('Button 3: Point value').value).toBe('1');
    // The first "Remove" is Head's.
    await tap('Remove');
    await tap('Save changes');
    expect(opened.saved.at(-1)).toEqual({
      scoringConfig: {
        buttons: {
          clean: [
            { label: 'Hand', value: 1, visible: false },
            { label: '', value: 1, visible: true },
          ],
        },
      },
    });
  });
});

describe('the points of a button the pad could not send', () => {
  const alerts = () =>
    [...document.body.querySelectorAll('[role="alert"]')].map((a) => a.textContent);

  it.each([
    ['Button 1: Point value', '12', '3', 'Point value: a whole number from 1 to 10.'],
    ['Button 1: Point value', '0', '3', 'Point value: a whole number from 1 to 10.'],
    ['Button 1: Attacker point', '1.5', '2', 'Attacker point: a whole number from 1 to 10.'],
    ['Button 1: Defender point', '11', '1', 'Defender point: a whole number from 0 to 10.'],
  ])(
    '%s at %s: says why, and saves nothing until it is put right',
    async (field, bad, good, why) => {
      opened = await open();
      await act(async () => named('Button 2: On pad').click());
      await act(async () => type(named(field), bad));
      expect(alerts()).toEqual([why]);
      await tap('Save changes');
      expect(opened.saved).toEqual([]);

      await act(async () => type(named(field), good));
      expect(alerts()).toEqual([]);
      await tap('Save changes');
      expect(opened.saved).toHaveLength(1);
    },
  );

  it('takes an afterblow worth 0', async () => {
    opened = await open();
    await act(async () => type(named('Button 1: Defender point'), '0'));
    expect(alerts()).toEqual([]);
    await tap('Save changes');
    expect(opened.saved).toHaveLength(1);
  });
});

describe('the afterblow mode above the afterblow buttons (B7)', () => {
  it.each([
    ['full', 'Afterblow mode: Full.', 'Afterblow mode: Deductive.'],
    ['deductive', 'Afterblow mode: Deductive.', 'Afterblow mode: Full.'],
  ] as const)('says the %s mode in force', async (mode, said, notSaid) => {
    opened = await open(mode);
    expect(document.body.textContent).toContain(said);
    expect(document.body.textContent).not.toContain(notSaid);
  });

  it('opens Match rules, where the mode is set', async () => {
    opened = await open();
    await tap('Change it on Match rules');
    expect(window.location.hash).toBe('#match-rules');
    expect(control('Afterblow mode')).not.toBeNull();
  });

  it('asks before it drops an edit not saved', async () => {
    opened = await open();
    await act(async () => named('Button 2: On pad').click());
    await tap('Change it on Match rules');
    expect(question()?.textContent).toContain('Leave without saving?');
    expect(window.location.hash).toBe('#scoring-pad');
  });

  it('is not said for a ruleset with no afterblow', async () => {
    opened = await openTab('scoring-pad', {
      row: { ruleset_grammar: { hasAfterblow: false, hasMaxDoubles: false } },
      effectiveRules: { scoring: { ...SCORING, buttons: { ...SCORING.buttons, afterblow: [] } } },
    });
    expect(document.body.textContent).not.toContain('Afterblow mode:');
  });
});
