/**
 * The presentation of a final fits the TV with the longest texts (the spec's "Fit"): nothing leaves the
 * screen, nothing is cut, nothing covers something else, and no word breaks in its middle. A name is
 * never cut with "…" here: it gets smaller, or takes more lines.
 *
 * The API is stubbed (`tv-stub.ts`, `tv-presentation-stub.ts`). A box is where the browser drew a text.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  ADA,
  MARY,
  openOnFinal,
  press,
  SAYS,
  stage,
  teamsOf,
  teamsOfSize,
  WITH_PHOTOS,
} from './tv-presentation-stub';

/** 60 characters, and 80 of the widest letters. */
const SCHOOL = 'Société des Arts Martiaux Historiques de la Vallée du Rhône.';
const WIDE = 'WMWMWM MWMWMW WM '.repeat(5).slice(0, 80);
const LOGO = '/photo-logo.svg';

/** One pair of long names, each with the longest of everything else. */
function longest(red: [string, string], blue: [string, string]) {
  const side = (fighter: typeof ADA, [givenName, familyName]: [string, string]) => ({
    ...fighter,
    givenName,
    familyName,
    text: WIDE,
    boutsWon: { won: 10, fought: 12 },
    hemaRank: 1204,
    medals: 12,
    winRate: 100,
  });
  return {
    bout: {
      ...WITH_PHOTOS,
      tournament: { name: 'Open international d’épée longue de la Vallée du Rhône' },
      bronzeBout: true,
      redFighterName: red.join(' ').trim(),
      blueFighterName: blue.join(' ').trim(),
      redClub: { name: SCHOOL, logoUrl: LOGO },
      blueClub: { name: SCHOOL, logoUrl: null },
    } as unknown as typeof WITH_PHOTOS,
    presentation: { ...SAYS, red: side(ADA, red), blue: side(MARY, blue) },
  };
}

/** Ten Fighters with the longest names, and two teams with names of 120 characters and of long words. */
const LONG_PEOPLE = [
  ['Wilhelmine', 'von Hohenfels-Brand'],
  ['Zoé', 'Unterschweinsteigerbergers'],
  ['Maria Anna', 'de la Cruz y Santos'],
  ['Константин', 'Рождественский'],
  ['BARTHOLOMEW', 'MONTGOMERY'],
  ['', 'Montmorency'],
  ['Bernadette', 'Hammermann'],
  ['Jean-Baptiste', 'Delacroix-Moreau'],
  ['Marie-Antoinette', 'de Montmorency'],
  ['Jean-Pierre', 'Wojciechowski'],
] as const;
const LONG_TEAM =
  'Association des Arts Martiaux Historiques Européens de la Vallée du Rhône, de la Saône et des Monts du Lyonnais équipe B';
/** 120 characters too, whose words cannot share a line. */
const WIDEST_TEAM = 'Quatrevingtmontois '.repeat(7).slice(0, 120);
function longestTeams(size: 3 | 10, blue: string, red = LONG_TEAM) {
  const people = LONG_PEOPLE.slice(0, size);
  const story = teamsOf(people, [...people].reverse(), { red, blue });
  const { tournament, bronzeBout } = longest(['', ''], ['', '']).bout;
  return { ...story, bout: { ...story.bout, tournament, bronzeBout } };
}

const STORIES = {
  'a name of 30 characters, a word of 26 letters': longest(
    ['Wilhelmine', 'von Hohenfels-Brand'],
    ['Zoé', 'Unterschweinsteigerbergers'],
  ),
  'a Cyrillic name, a name in capitals': longest(
    ['Константин', 'Рождественский'],
    ['BARTHOLOMEW', 'MONTGOMERY'],
  ),
  'a name of four words, one name alone': longest(
    ['Maria Anna', 'de la Cruz y Santos'],
    ['', 'Montmorency'],
  ),
  'ten letters on each line': longest(['Bernadette', 'Hammermann'], ['Jean-Pierre', 'Wojciechow']),
  'two teams of three': teamsOfSize(3),
  'two teams of ten': teamsOfSize(10),
  'two teams of three, long names': longestTeams(3, WIDEST_TEAM, `B ${WIDEST_TEAM}`.slice(0, 120)),
  'two teams of ten, long names': longestTeams(10, 'Unterschweinsteigerbergers B'),
  // Where the name of a team takes the most room of its type.
  'two teams of ten, names on the edge of a size': teamsOf(LONG_PEOPLE, LONG_PEOPLE, {
    red: 'Lames Montgomery',
    blue: 'Compagnie Quatrevingtmontois des Chevaliers',
  }),
};

test('the fixtures are as long as they say', () => {
  expect(SCHOOL).toHaveLength(60);
  expect(WIDE).toHaveLength(80);
  expect(LONG_TEAM).toHaveLength(120);
  expect('Wilhelmine von Hohenfels-Brand').toHaveLength(30);
  expect('Unterschweinsteigerbergers').toHaveLength(26);
});

/** The words that stand on two lines. A line breaks at a space and after a hyphen only. */
const brokenWords = (page: Page) =>
  stage(page).evaluate((drawn) => {
    const broken: string[] = [];
    const texts = document.createTreeWalker(drawn, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode as Text;
      for (const word of text.data.matchAll(/[^\s-]+/g)) {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        const lines = new Set([...range.getClientRects()].map(({ top }) => Math.round(top)));
        if (lines.size > 1) broken.push(word[0]);
      }
    }
    return broken;
  });

/** Every text on the stage that leaves the screen, is cut, or covers another text or a photo. */
const misplaced = (page: Page) =>
  stage(page).evaluate((drawn) => {
    const boxes = [...drawn.querySelectorAll('p')]
      .filter((p) => p.textContent!.trim() !== '')
      .map((p) => {
        // The width of its letters, and the height of its lines.
        const range = document.createRange();
        range.selectNodeContents(p);
        const { left, right } = range.getBoundingClientRect();
        const { top, bottom } = p.getBoundingClientRect();
        const cut = [p, ...p.querySelectorAll('span')].some(
          (el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth,
        );
        return { text: p.textContent!.trim().slice(0, 30), left, right, top, bottom, cut };
      });
    const photos = [...drawn.querySelectorAll('[data-testid^="presentation-photo"]')]
      .filter((el) => getComputedStyle(el).visibility === 'visible')
      .map((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        return { text: 'a photo', left, right, top, bottom, cut: false };
      });
    type Box = (typeof boxes)[number];
    // Half a pixel is a rounding, not a fault.
    const cover = (a: Box, b: Box) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const all = [...photos, ...boxes];
    return all.flatMap((box, at) => [
      ...(box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight
        ? [`"${box.text}" leaves the screen (${box.right}, ${box.bottom})`]
        : []),
      ...(box.cut ? [`"${box.text}" is cut`] : []),
      ...all
        .slice(at + 1)
        .filter((other) => cover(box, other))
        .map((other) => `"${box.text}" covers "${other.text}"`),
    ]);
  });

for (const [width, height] of [
  [1920, 1080],
  [1280, 720],
  [1024, 768],
  // A browser with its bars on a 1080p TV: short and wide.
  [1920, 900],
] as const) {
  for (const locale of ['en-GB', 'fr-FR']) {
    test.describe(`${width} × ${height}, ${locale}`, () => {
      test.use({ viewport: { width, height }, locale });

      for (const [name, story] of Object.entries(STORIES)) {
        test(name, async ({ page }) => {
          // Each step is drawn at once: the places are the same, and nobody waits for a movement.
          await page.emulateMedia({ reducedMotion: 'reduce' });
          const tv = await openOnFinal(page, story);
          for (const step of [1, 2, 3, 4] as const) {
            await press(page, tv, step);
            await expect(
              stage(page)
                .getByText(/^1[01] \/ 12$/)
                .first(),
            ).toBeVisible();
            expect(await brokenWords(page), `step ${step}`).toEqual([]);
            expect(await misplaced(page), `step ${step}`).toEqual([]);
          }
        });
      }
    });
  }
}
