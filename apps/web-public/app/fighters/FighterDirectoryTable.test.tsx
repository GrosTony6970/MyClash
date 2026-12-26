import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { parseDirectoryFilters } from './directory-filters';
import { FighterDirectoryTable } from './FighterDirectoryTable';

/**
 * A row inside a row is no HTML: the browser moves it out, the page is no longer the one the server
 * sent, and React throws all of it away and draws it again. `DataTableHead` draws the header's row.
 */
it('the directory`s table has no row inside a row', () => {
  const fighter = {
    id: 'gp-lea',
    slug: 'lea-martin',
    displayName: 'Léa Martin',
    givenName: 'Léa',
    familyName: 'Martin',
    photoUrl: null,
    countryCode: 'FR',
    clubName: null,
    clubSlug: null,
    weapons: ['longsword'],
  };
  const html = renderToStaticMarkup(
    <I18nProvider locale="en">
      <FighterDirectoryTable fighters={[fighter]} filters={parseDirectoryFilters({})} />
    </I18nProvider>,
  );
  // The header's row, then the fighter's: each closes before the next one opens.
  expect(html.match(/<\/?tr\b/g)).toEqual(['<tr', '</tr', '<tr', '</tr']);
});
