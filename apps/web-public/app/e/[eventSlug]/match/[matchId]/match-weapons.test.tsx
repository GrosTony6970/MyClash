// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { BoutTeam } from '@myclash/types/lineups';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import type { MatchSummary } from './match-row';
import { MatchWeaponsLines } from './match-weapons';

/**
 * The weapon each Fighter holds in this bout, on the public bout page (the Armoury, D17, ruling
 * 1418): one line per number that holds a weapon, under its team. Lyon (red: Anna Martin 1, Ben
 * Roy 2, no one at 3) meets Paris (blue). A bout of no Armoury carries no `matchWeapons`, and the
 * page draws nothing: the weapon per seat never shows here.
 */
const LYON: BoutTeam = {
  size: 3,
  members: [
    { teamSlotId: 's1', position: 1, name: 'Anna Martin' },
    { teamSlotId: 's2', position: 2, name: 'Ben Roy' },
  ],
};

const SUMMARY = {
  roundCode: 'LSW-P1-M1',
  redName: 'Lyon Blades',
  blueName: 'Paris Rapiers',
  redColour: 'teal',
  blueColour: 'amber',
  redTeam: LYON,
  blueTeam: 'unknown',
  matchWeapons: { red: ['Longsword', null, 'Sabre'], blue: [null, 'Rapier'] },
} as MatchSummary;

function render(summary: MatchSummary, locale: 'en' | 'fr' = 'en'): HTMLElement {
  const host = document.createElement('div');
  // Our own markup, rendered by React from test data.
  host.innerHTML = renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <MatchWeaponsLines summary={summary} />
    </I18nProvider>,
  );
  return host;
}

const lines = (host: HTMLElement, side: 'red' | 'blue') =>
  [...host.querySelectorAll(`[data-testid="match-weapons-${side}"] li`)].map(
    (li) => li.textContent,
  );

describe('the weapon of each Fighter in this bout', () => {
  it('a named member shows her name; a number no one holds shows "Number N"', () => {
    const host = render(SUMMARY);
    expect(host.querySelector('h2')?.textContent).toBe('Weapons in this bout');
    expect(host.querySelector('[data-testid="match-weapons-red"]')?.textContent).toContain(
      'Lyon Blades',
    );
    // Number 2 holds no weapon: no line.
    expect(lines(host, 'red')).toEqual(['1 · Anna Martin · Longsword', 'Number 3 · Sabre']);
  });

  it("a team whose roster was not read ('unknown'): 'Number 2'", () => {
    expect(lines(render(SUMMARY), 'blue')).toEqual(['Number 2 · Rapier']);
  });

  // The roster sends '' for a Slot whose Person it could not read (`team-roster-read.ts`).
  it('a member sent with no name: "Number 1"', () => {
    const nameless: BoutTeam = {
      size: 3,
      members: [{ teamSlotId: 's1', position: 1, name: ' ' }],
    };
    expect(lines(render({ ...SUMMARY, redTeam: nameless }), 'red')).toEqual([
      'Number 1 · Longsword',
      'Number 3 · Sabre',
    ]);
  });

  it('a side with no weapon: its team is not listed', () => {
    const host = render({ ...SUMMARY, matchWeapons: { red: ['Longsword'], blue: [] } });
    expect(lines(host, 'red')).toEqual(['1 · Anna Martin · Longsword']);
    expect(host.querySelector('[data-testid="match-weapons-blue"]')).toBeNull();
  });

  it('French: the French words', () => {
    const host = render(SUMMARY, 'fr');
    expect(host.querySelector('h2')?.textContent).toBe('Armes de ce combat');
    expect(lines(host, 'red')).toEqual(['1 · Anna Martin · Longsword', 'Numéro 3 · Sabre']);
  });
});

describe('nothing drawn', () => {
  it.each([
    ['no field (no Armoury, or an older API)', undefined],
    ["not read ('unknown')", 'unknown'],
    ['no weapon on either side', { red: [], blue: [null] }],
    ['a damaged value', { red: 'Rapier' }],
  ])('%s: empty markup', (_, matchWeapons) => {
    const summary = { ...SUMMARY, matchWeapons } as MatchSummary;
    expect(render(summary).innerHTML).toBe('');
  });

  it('the weapon per seat alone never shows here', () => {
    const summary = { ...SUMMARY, matchWeapons: undefined, seatWeapons: ['Rapier'] };
    expect(render(summary as MatchSummary).innerHTML).toBe('');
  });
});
