import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type * as Ui from '@myclash/ui';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { SimulatedTimeBadge } from './SimulatedTimeBadge';

const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  SimulatedTimeBadge: ({ placement }: { placement: string }) => <i>{placement}</i>,
}));

/** A line at the top of a page (ruling 1885), but on a TV screen, which it would push off its own edge. */
it.each([
  ['/', 'line'],
  ['/e/open/t/displays', 'line'],
  ['/e/open/display', 'chip'],
  ['/e/open/lice/Piste%201/display', 'chip'],
])('on %s the simulated clock is a %s', (path, placement) => {
  at.path = path;
  const html = renderToStaticMarkup(
    <I18nProvider locale="en">
      <SimulatedTimeBadge />
    </I18nProvider>,
  );
  expect(html).toBe(`<i>${placement}</i>`);
});
