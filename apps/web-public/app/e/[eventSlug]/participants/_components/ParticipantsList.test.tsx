// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import type { ParticipantLike } from './filter-participants';
import { ParticipantsList } from './ParticipantsList';

/**
 * The Event's Participants page (slice 4 plan, ruling 1246): a team member's Tournament reads
 * "Team Open · Lyon" and links her team's page, in the cards (narrow) and in the table (wide).
 * A Registration's entry still links its Tournament.
 */

const ANNA: ParticipantLike = {
  personId: 'p-anna',
  globalPersonId: 'gp-anna',
  displayName: 'Anna Example',
  clubName: null,
  clubAbbrev: null,
  isReferee: false,
  isInstructor: false,
  tournaments: [
    {
      id: 't-long',
      slug: 'longsword-open',
      name: 'Longsword Open',
      color: null,
      registrationState: 'active',
      team: null,
    },
    {
      id: 't-team',
      slug: 'team-open',
      name: 'Team Open',
      color: null,
      registrationState: 'active',
      team: { name: 'Lyon', slug: 'lyon' },
    },
  ],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function draw(participant: ParticipantLike = ANNA) {
  act(() => {
    root.render(
      <I18nProvider locale="en">
        <ParticipantsList eventSlug="fal" participants={[participant]} />
      </I18nProvider>,
    );
  });
}

/** Each pill of one layout, as `text -> href`. */
const pillsOf = (layout: Element | null) =>
  Array.from(layout?.querySelectorAll('li a[class*="rounded-full"]') ?? []).map(
    (a) => `${a.textContent} -> ${a.getAttribute('href')}`,
  );

describe('ParticipantsList: the team pill (ruling 1246)', () => {
  it.each([
    ['the cards', 'ul.md\\:hidden'],
    ['the table', 'div.md\\:block table'],
  ])('in %s, links the team page for a team entry and the Tournament otherwise', (_, layout) => {
    draw();
    expect(pillsOf(container.querySelector(layout))).toEqual([
      'Longsword Open -> /e/fal/t/longsword-open',
      'Team Open · Lyon -> /e/fal/t/team-open/team/lyon',
    ]);
  });

  it('encodes a slug that needs it once, in both links', () => {
    draw({
      ...ANNA,
      tournaments: ANNA.tournaments.map((entry) => ({
        ...entry,
        slug: `${entry.slug} é`,
        team: entry.team && { ...entry.team, slug: 'lyon é' },
      })),
    });
    expect(pillsOf(container.querySelector('ul.md\\:hidden'))).toEqual([
      'Longsword Open -> /e/fal/t/longsword-open%20%C3%A9',
      'Team Open · Lyon -> /e/fal/t/team-open%20%C3%A9/team/lyon%20%C3%A9',
    ]);
  });
});
