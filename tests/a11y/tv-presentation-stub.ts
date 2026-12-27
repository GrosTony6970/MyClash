/**
 * The presentation of a final on the piste's TV, in a browser (ruling 1824). Nobody has a pad here: a
 * press is the bout's next read, with another step. The fixture's names are `tv-stub.ts`'s, and the
 * photos are plain squares.
 */
import { expect, type Page } from '@playwright/test';
import { BOARD, FINAL, IDLE, openPisteTv, type PisteBoard } from './tv-stub';

export type Step = 1 | 2 | 3 | 4;

export const ADA = {
  kind: 'fighter',
  givenName: 'Ada',
  familyName: 'Lovelace',
  photoUrl: '/photo-ada.svg',
  club: FINAL.redClub,
  text: 'Left-handed. Started with a broomstick in the garden.',
  boutsWon: { won: 7, fought: 8 },
  hemaRank: 112,
  medals: 5,
  winRate: 68,
};
export const MARY = {
  kind: 'fighter',
  givenName: 'Mary',
  familyName: 'Somerville',
  photoUrl: '/photo-mary.svg',
  club: FINAL.blueClub,
  text: 'Third final in a row, still looking for the gold.',
  boutsWon: { won: 8, fought: 8 },
  hemaRank: 164,
  medals: 3,
  winRate: 61,
};
export const SAYS = { shown: true, red: ADA, blue: MARY, met: { red: 2, blue: 1, times: 3 } };

/** Both Fighters have a photo. */
export const WITH_PHOTOS = {
  ...FINAL,
  redFighterPhotoUrl: ADA.photoUrl,
  blueFighterPhotoUrl: MARY.photoUrl,
};

const SQUARE = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#475569"/><circle cx="256" cy="200" r="90" fill="#94a3b8"/></svg>`;

/** The two photos answer. A story whose photo is lost routes its address again. */
export async function stubPhotos(page: Page) {
  await page.route('**/photo-*.svg', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: SQUARE }),
  );
}

/** The piste's TV on the final, before the first press: the scoreboard is up. */
export async function openOnFinal(
  page: Page,
  { bout = WITH_PHOTOS, presentation = SAYS as object | 500 } = {},
): Promise<PisteBoard> {
  await stubPhotos(page);
  const tv = await openPisteTv(page, { board: BOARD, bout, clock: IDLE, presentation });
  await expect(page.getByText(bout.blueFighterName).first()).toBeVisible();
  return tv;
}

export const stage = (page: Page) => page.getByTestId('presentation');
export const photo = (page: Page, color: 'red' | 'blue') =>
  page.getByTestId(`presentation-photo-${color}`);

/** The table presses, and the TV reads its bout again at once: a TV reads when its window wakes up. */
export async function press(page: Page, tv: PisteBoard, step: Step | null) {
  tv.bout = { ...tv.bout, presentationStep: step };
  await readAgain(page);
  if (step === null) await expect(stage(page)).toHaveCount(0);
  else await expect(stage(page)).toHaveAttribute('data-step', String(step));
}

export const readAgain = (page: Page) =>
  page.evaluate(() => void window.dispatchEvent(new Event('focus')));

/** What moved at the paint of each step, in the order of the steps. */
export interface StepMovement {
  step: string;
  /** The keyframes that play: `motion-present-…`. */
  plays: string[];
  /** The photos whose place or size goes to its new value. */
  travels: string[];
}

declare global {
  interface Window {
    __steps: StepMovement[];
  }
}

/**
 * Writes down what moves at the very paint of each step. A movement lasts 420 ms at most, so a test
 * that looks later can see nothing and prove nothing. Before the page loads.
 */
export async function recordSteps(page: Page) {
  await page.addInitScript(() => {
    window.__steps = [];
    let last: string | null = null;
    const write = () => {
      const drawn = document.querySelector<HTMLElement>('[data-testid="presentation"]');
      const step = drawn?.dataset.step ?? null;
      if (step === last) return;
      last = step;
      if (step === null) return;
      const moving = document
        .getAnimations()
        .filter((one) => drawn!.contains((one.effect as KeyframeEffect).target));
      const plays = moving.flatMap((one) => (one instanceof CSSAnimation ? one.animationName : []));
      const travels = moving.flatMap((one) => {
        const id = ((one.effect as KeyframeEffect).target as HTMLElement).dataset.testid ?? '';
        return one instanceof CSSTransition && id.startsWith('presentation-photo') ? id : [];
      });
      window.__steps.push({
        step,
        plays: [...new Set(plays)].sort(),
        travels: [...new Set(travels)].sort(),
      });
    };
    new MutationObserver(write).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-step'],
    });
  });
}

export const stepsOf = (page: Page) => page.evaluate(() => window.__steps);
