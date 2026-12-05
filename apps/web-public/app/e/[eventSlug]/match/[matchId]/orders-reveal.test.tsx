// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DeclaredOrders, DeclaredPlace } from '@myclash/types/lineups';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { mapMatchRow, type MatchSummary } from './match-row';
import { OrdersReveal } from './orders-reveal';

/**
 * The declared pair on the public bout page (slice 5; ruling 1252, Call 18): from the reveal until
 * the bout ends, each team's Order under its own side. Lyon (red, team `team-2`) and Paris (blue,
 * team `team-1`): the pair lists Paris first, as the server sorts it by team id, so each list must
 * find its team by id and stand under its colour.
 */
const place = (name: string, position: number): DeclaredPlace => ({
  position,
  teamSlotId: `slot-${name}`,
  name,
  removed: false,
});
const PAIR: DeclaredOrders = {
  clientUuid: 'pair-1',
  recordedAt: '2027-06-21T10:00:00.000Z',
  teams: [
    { teamId: 'team-1', places: [place('Zoé', 3), place('Xavier', 1), place('Yann', 2)] },
    {
      teamId: 'team-2',
      places: [
        place('Ben', 2),
        { position: 3, teamSlotId: null, name: null, removed: false },
        place('Anna', 1),
      ],
    },
  ],
};

const bout = (status: string, red: string | null = 'team-2', blue: string | null = 'team-1') =>
  mapMatchRow({
    id: 'm-1',
    status,
    red_registration_id: red ? null : 'reg-ada',
    blue_registration_id: blue ? null : 'reg-mary',
    red_team_id: red,
    blue_team_id: blue,
  });

const SUMMARY = {
  roundCode: 'LSW-P1-M1',
  redName: 'Lyon Blades',
  blueName: 'Paris Rapiers',
  redColour: 'teal',
  blueColour: 'amber',
} as MatchSummary;

function render(orders: DeclaredOrders | null, match = bout('scheduled')): HTMLElement {
  const host = document.createElement('div');
  // Our own markup, rendered by React from test data.
  host.innerHTML = renderToStaticMarkup(
    <I18nProvider locale="en">
      <OrdersReveal orders={orders} match={match} summary={SUMMARY} />
    </I18nProvider>,
  );
  return host;
}

const list = (host: HTMLElement, side: 'red' | 'blue') =>
  [...host.querySelectorAll(`[data-testid="orders-${side}"] li`)].map((li) => li.textContent);

describe('the declared pair on the bout page', () => {
  it("shows each team's order under its own side, each team found by its id", () => {
    const host = render(PAIR);

    expect(host.querySelector('h2')?.textContent).toBe('Declared orders');
    expect(host.querySelector('[data-testid="orders-red"]')?.textContent).toContain('Lyon Blades');
    expect(list(host, 'red')).toEqual(['Ben', 'Fighter 3', 'Anna']);
    expect(host.querySelector('[data-testid="orders-blue"]')?.textContent).toContain(
      'Paris Rapiers',
    );
    expect(list(host, 'blue')).toEqual(['Zoé', 'Xavier', 'Yann']);
    // Red's list comes first in the page, as red's side does above it.
    const html = host.innerHTML;
    expect(html.indexOf('orders-red')).toBeLessThan(html.indexOf('orders-blue'));
  });

  // T12-T14 review M-3 (the controller's call): "2. Fighter 3" mixed the place and the number. The
  // list's order is the sequence; a screen reader still hears an ordered list of three.
  it('draws no place numerals: an ordered list with no markers, kept a list for screen readers', () => {
    for (const side of ['red', 'blue'] as const) {
      const ol = render(PAIR).querySelector(`[data-testid="orders-${side}"] ol`)!;
      expect(ol.getAttribute('role')).toBe('list');
      expect(ol.className).toMatch(/\blist-none\b/);
      expect(ol.className).not.toMatch(/\blist-(decimal|disc)\b/);
      expect(ol.querySelectorAll('li')).toHaveLength(3);
    }
  });

  it('shows it while the bout runs, until the bout ends', () => {
    for (const status of ['running', 'paused']) {
      expect(list(render(PAIR, bout(status)), 'red')).toHaveLength(3);
    }
    for (const status of ['completed', 'voided']) {
      expect(render(PAIR, bout(status)).innerHTML).toBe('');
    }
  });

  it('shows nothing without a pair', () => {
    expect(render(null).innerHTML).toBe('');
  });

  it("shows nothing on a bout of Fighters, or when the pair does not hold a side's team", () => {
    expect(render(PAIR, bout('scheduled', null, null)).innerHTML).toBe('');
    expect(render(PAIR, bout('scheduled', 'team-2', 'team-3')).innerHTML).toBe('');
  });
});
