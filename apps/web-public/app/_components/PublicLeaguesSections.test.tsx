import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@myclash/next-i18n/client', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

import { PublicLeaguesSections, type PublicLeague } from './PublicLeaguesSections';

const league = (name: string, over: Partial<PublicLeague> = {}): PublicLeague => ({
  id: name,
  slug: name,
  name,
  season_year: 2026,
  finalized_at: null,
  ...over,
});
const EMPTY = 'publicApp.home.leaguesEmptyDescription';
const ACTIVE = 'publicApp.home.sectionActiveLeagues';
const PAST = 'publicApp.home.sectionPastLeagues';

/** The names under each title. */
function drawn(leagues: PublicLeague[]) {
  const html = renderToStaticMarkup(<PublicLeaguesSections leagues={leagues} />);
  const [before = '', past = ''] = html.split(PAST);
  const active = before.split(ACTIVE)[1] ?? '';
  const names = (part: string) => leagues.map((l) => l.name!).filter((name) => part.includes(name));
  return { html, active: names(active), past: names(past) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-02T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('the Leagues tab of the home page', () => {
  it('keeps a season active in January until its League is closed', () => {
    const { active, past } = drawn([
      league('Alpha'),
      league('Bravo', { finalized_at: '2026-12-20T00:00:00Z' }),
      league('Charlie', { season_year: 2025 }),
      league('Delta', { season_year: 2027 }),
    ]);
    expect(active).toEqual(['Alpha', 'Delta']);
    expect(past).toEqual(['Bravo', 'Charlie']);
  });

  it.each([
    ['past ones', league('Bravo', { finalized_at: '2026-12-20T00:00:00Z' }), ACTIVE],
    ['active ones', league('Alpha'), PAST],
  ])('never says "no League" above or under a list of %s', (_what, only, otherTitle) => {
    const { html } = drawn([only]);
    expect(html).toContain(only.name);
    expect(html).not.toContain(EMPTY);
    expect(html).not.toContain(otherTitle);
  });

  it('says it when there is none at all', () => {
    expect(renderToStaticMarkup(<PublicLeaguesSections leagues={[]} />)).toContain(EMPTY);
  });
});
