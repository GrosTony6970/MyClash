// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { LiveMatchCard, type LiveMatchCardMatch } from './LiveMatchCard';

/**
 * The event home's live card by call 44 (slice 6 plan, B10c): Lyon Blades lead Paris Rapiers 1 duel
 * to 0 and trail duel 2 at 2–4. The card shows the running duel's points with the duel pill, and
 * greens the side ahead on duels (Lyon), never the side ahead on points. An individual best-of
 * keeps today's green (the higher score).
 */
const t = createTranslator(getMessages('en'));

const DUEL_BOUT: LiveMatchCardMatch = {
  id: 'm-1',
  roundCode: 'LSW-P1-M1',
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Paris Rapiers',
  status: 'running',
  redScore: 2,
  blueScore: 4,
  redRoundWins: 1,
  blueRoundWins: 0,
  duels: true,
  currentRound: 2,
  duelCount: 3,
  liceName: 'Piste 1',
  tournamentName: 'Team Longsword',
};

function draw(match: LiveMatchCardMatch) {
  document.body.innerHTML = renderToStaticMarkup(
    <LiveMatchCard match={match} href="/e/x/match/m-1" armed t={t} />,
  );
  const [red, blue] = [...document.querySelectorAll('p.text-2xl > span:not(.mx-1\\.5)')];
  return {
    red: red?.textContent,
    blue: blue?.textContent,
    green: [red, blue].map((side) => side?.classList.contains('text-success')),
    pill: document.querySelector('[data-testid="duel-pill"]')?.textContent ?? null,
  };
}

describe('the live card of a duel bout', () => {
  it('shows the running duel’s points, the pill, and greens the side ahead on duels', () => {
    const card = draw(DUEL_BOUT);
    expect([card.red, card.blue]).toEqual(['2', '4']);
    expect(card.pill).toBe('Duel 2 of 3 · 1–0');
    expect(card.green).toEqual([true, false]);
  });

  it('an individual best-of greens the higher score, with no pill (the anti-goal)', () => {
    const card = draw({ ...DUEL_BOUT, duels: false, duelCount: null });
    expect([card.red, card.blue]).toEqual(['2', '4']);
    expect(card.pill).toBeNull();
    expect(card.green).toEqual([false, true]);
  });
});
