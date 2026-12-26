import { existsSync, globSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A `loading.tsx` also covers every page of the folders under it. The two that draw a page's top block
 * (`OpeningBox`) are for that page alone: a bout's screen on a TV, a Tournament's statistics and a team's
 * page keep the Event's own loading state.
 */
const EVENT = join(__dirname, 'e', '[eventSlug]');
const at = (path: string) => path.replaceAll('\\', '/');

/** The loading files that a page passes on its way in, from the Event's folder down. */
function loadingOf(page: string): string[] {
  const found: string[] = [];
  for (let folder = dirname(page); ; folder = dirname(folder)) {
    if (existsSync(join(EVENT, folder, 'loading.tsx'))) found.unshift(at(folder));
    if (folder === '.') return found;
  }
}

describe('the loading state of the pages of an Event', () => {
  const pages = globSync('**/page.tsx', { cwd: EVENT });

  it('a bout`s page and a Tournament`s page have their own', () => {
    const own = pages.filter((page) => loadingOf(page).length > 1).map(at);
    expect(own.sort()).toEqual([
      'match/[matchId]/(bout)/page.tsx',
      't/[tournamentSlug]/(tournament)/page.tsx',
    ]);
  });

  it('every other page has the Event`s, the TV screen of a bout too', () => {
    const screen = pages.find((page) => at(page) === 'match/[matchId]/display/page.tsx');
    expect(loadingOf(screen!)).toEqual(['.']);
  });
});
