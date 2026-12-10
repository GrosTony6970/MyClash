// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import type { PublicTeam } from '@myclash/types/public-team';
import { TeamsPanel } from './TeamsPanel';

/**
 * The Teams tab marks an out team (slice 8, ruling 1343; Call 93): Marc withdrew Lyon Blades from
 * the Team Open. Lyon stays listed, with the word; Nice Lames, still in, shows none. The teams are
 * the API's `PublicTeam`, as `GET …/teams` sends them.
 */
const team = (name: string, slug: string, outStatus: PublicTeam['outStatus']): PublicTeam => ({
  sideId: `team-${slug}`,
  name,
  slug,
  colour: null,
  logoUrl: null,
  size: 2,
  captainName: null,
  members: [{ name: 'Anna', position: 1, captain: false }],
  outStatus,
});
const LYON = team('Lyon Blades', 'lyon', 'withdrawn');
const NICE = team('Nice Lames', 'nice', null);

function cards(locale: 'en' | 'fr', teams: PublicTeam[] = [LYON, NICE]): string[] {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    <TeamsPanel
      teams={teams}
      eventSlug="open"
      tournamentSlug="team-open"
      t={createTranslator(getMessages(locale))}
    />,
  );
  return [...host.querySelectorAll('li h3')].map((title) => title.textContent?.trim() ?? '');
}

describe('the Teams tab marks an out team (ruling 1343)', () => {
  it("Lyon withdrawn: its card's title says Withdrawn; Nice, still in, says nothing", () => {
    expect(cards('en')).toEqual(['Lyon Blades Withdrawn', 'Nice Lames']);
  });

  it('Lyon disqualified: Disqualified', () => {
    expect(cards('en', [{ ...LYON, outStatus: 'disqualified' }])).toEqual([
      'Lyon Blades Disqualified',
    ]);
  });

  it('in French, a team is feminine: « Retirée », « Disqualifiée »', () => {
    expect(cards('fr', [LYON, { ...NICE, outStatus: 'disqualified' }])).toEqual([
      'Lyon Blades Retirée',
      'Nice Lames Disqualifiée',
    ]);
  });

  // Review D10, Important 1: during a deploy the page may be newer than the API, which sends no
  // `outStatus`. The tab still draws every team, with no badge.
  it('a team with no outStatus in the answer: its name, no badge, no crash', () => {
    const { outStatus: _none, ...lyonOfAnOlderApi } = LYON;
    expect(cards('en', [lyonOfAnOlderApi as PublicTeam, NICE])).toEqual([
      'Lyon Blades',
      'Nice Lames',
    ]);
  });

  it('a word the page does not know draws no badge', () => {
    const excluded = { ...LYON, outStatus: 'excluded' } as unknown as PublicTeam;
    expect(cards('en', [excluded])).toEqual(['Lyon Blades']);
  });

  // Closing review 8-5 M3: the space before the badge comes with the badge, never alone.
  it('the space is the badge’s: one before the word, none after a team still in', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(
      <TeamsPanel
        teams={[LYON, NICE]}
        eventSlug="open"
        tournamentSlug="team-open"
        t={createTranslator(getMessages('en'))}
      />,
    );
    const titles = [...host.querySelectorAll('li h3')].map((title) => title.textContent);
    expect(titles).toEqual(['Lyon Blades Withdrawn', 'Nice Lames']);
  });
});
