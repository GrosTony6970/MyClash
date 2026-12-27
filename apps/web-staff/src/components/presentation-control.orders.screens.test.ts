// @vitest-environment jsdom
/**
 * Lyon Blades and Dijon Sabres declared their orders in secret, and both are revealed. The scoreboard
 * shows the two orders until the Start, and the presentation covers it: after the comparison the pad's
 * main button gives the scoreboard back (ruling 1846).
 */
import { describe, expect, it, vi } from 'vitest';
import { STEP_ARMS_MS } from '../hooks/use-step-guard';
import {
  button,
  draw,
  host,
  live,
  sent,
  serverAnswers,
  steps,
  tap,
  tapNow,
  TEAMS,
  waitMs,
  words,
  type Drawn,
} from './presentation-control.fixtures';

const roster = (name: string) => ({
  size: 1,
  members: [{ teamSlotId: `slot-${name}`, position: 1, name }],
});
const BLIND: Drawn['match'] = {
  ...TEAMS,
  blindLineUp: true,
  redTeam: roster('Anna'),
  blueTeam: roster('Yann'),
  presentationStep: 4,
};
const LINE_UPS = 'Next: declared orders';

describe('after the comparison', () => {
  it('goes to the scoreboard with the two orders: the press is that of "Stop", which stays', async () => {
    serverAnswers(() => Response.json({ presentationStep: null }));
    await draw({ match: BLIND, ordersRevealed: true });
    expect(live()).toEqual(['Back', LINE_UPS, 'Stop']);
    button(LINE_UPS).focus();
    await tap(LINE_UPS);
    expect(sent()).toEqual([null]);
    expect(steps).toEqual([null]);
    expect(words()).toEqual(['Present the teams']);
    expect(document.activeElement).toBe(button('Present the teams'));
  });

  it('in French', async () => {
    await draw({ match: BLIND, ordersRevealed: true, locale: 'fr' });
    expect(words()).toEqual(['Retour', 'Suivant : ordres déclarés', 'Arrêter']);
  });

  it.each<[string, Drawn]>([
    ['the orders are not revealed yet', { match: BLIND }],
    ['the line-up is not blind', { match: { ...BLIND, blindLineUp: false }, ordersRevealed: true }],
    ['two Fighters meet', { match: { presentationStep: 4 }, ordersRevealed: true }],
  ])('has no main button, and says nothing of an order, when %s', async (_name, page) => {
    await draw(page);
    expect(words()).toEqual(['Back', 'Stop']);
    expect(host.textContent).not.toMatch(/order|declared/i);
  });

  it.each([1, 2, 3] as const)('is not offered before it, on step %i', async (step) => {
    await draw({ match: { ...BLIND, presentationStep: step }, ordersRevealed: true });
    expect(words()).not.toContain(LINE_UPS);
  });

  it('is off with no network', async () => {
    await draw({ match: BLIND, ordersRevealed: true, online: false });
    await tap(LINE_UPS);
    expect(live()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  // It stands where "Next: comparison" was: a double tap would take the comparison off at once.
  it('listens after half a second', async () => {
    await draw({ match: { ...BLIND, presentationStep: 3 }, ordersRevealed: true });
    await tap('Next: comparison');
    await tapNow(LINE_UPS);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    waitMs(STEP_ARMS_MS);
    await tapNow(LINE_UPS);
    expect(sent()).toEqual([4, null]);
  });

  it('goes at the Start', async () => {
    await draw({ match: BLIND, ordersRevealed: true });
    await draw({ match: BLIND, ordersRevealed: true, boutStatus: 'running' });
    expect(words()).toEqual([]);
  });
});
