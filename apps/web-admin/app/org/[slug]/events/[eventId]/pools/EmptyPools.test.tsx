import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { EmptyPools } from './EmptyPools';

/** The empty Pools page says what is missing first, with the page to do it on (UX U26). */
vi.mock('next/navigation', () => ({ useParams: () => ({ slug: 'club', eventId: 'ev1' }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const html = (props: { hasTournament: boolean; nobody: boolean; team: boolean }) =>
  renderToStaticMarkup(
    <I18nProvider locale="en">
      <EmptyPools {...props} />
    </I18nProvider>,
  );

describe('EmptyPools', () => {
  it.each([
    [{ hasTournament: false, nobody: true, team: false }, 'No tournament', 'tournaments'],
    [{ hasTournament: true, nobody: true, team: false }, 'Nobody is entered', 'persons'],
    [{ hasTournament: true, nobody: true, team: true }, 'no team yet', 'teams'],
  ])('%o', (props, words, page) => {
    expect(html(props)).toContain(words);
    expect(html(props)).toContain(`href="/org/club/events/ev1/${page}"`);
  });

  it('says to generate only when there is somebody to draw', () => {
    const drawn = html({ hasTournament: true, nobody: false, team: false });
    expect(drawn).toContain('click Generate');
    expect(drawn).not.toContain('<a ');
  });
});
