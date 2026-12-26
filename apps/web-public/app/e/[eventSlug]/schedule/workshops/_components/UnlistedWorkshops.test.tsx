import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { UnlistedWorkshop } from '../_lib/workshop-grid-data';
import { UnlistedWorkshops } from './UnlistedWorkshops';

vi.mock('next/link', () => ({ default: ({ children }: { children: unknown }) => children }));

const dagger: UnlistedWorkshop = {
  key: 's-1',
  id: 'w-1',
  title: 'Dagger',
  color: null,
  category: null,
  level: null,
  instructorNames: ['Zoé Petit'],
  startsAt: '2027-05-22T12:00:00Z',
  href: '/e/open/w/dagger',
  cancelled: false,
};
const draw = (workshop: UnlistedWorkshop, locale: 'en' | 'fr') =>
  renderToStaticMarkup(
    createElement(UnlistedWorkshops, {
      heading: 'Venue to be confirmed',
      workshops: [workshop],
      clock: { tz: 'Europe/Paris', locale },
      t: (key: string) => key,
    }),
  ).replace(/<[^>]+>/g, ' ');

describe('a Workshop the grid cannot place', () => {
  it('says its day and its time on the Event’s clock, in the reader’s language', () => {
    expect(draw(dagger, 'fr')).toMatch(/samedi 22 mai.*14:00/);
    expect(draw(dagger, 'en')).toMatch(/Saturday.*22 May.*14:00/);
  });

  it('says none when it has none', () => {
    expect(draw({ ...dagger, startsAt: null }, 'en')).not.toMatch(/\d/);
  });
});
