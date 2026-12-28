import { keptAt } from './kept-pages';

/** Does the host this page came from answer? Any answer will do. */
async function networkAnswers(): Promise<boolean> {
  try {
    // raw-fetch-exempt: a small file of this site, not the API, whose reads are counted per hall.
    await fetch('/manifest.json', { method: 'HEAD', cache: 'no-store' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Draws the page on screen again on the server. Not one the phone kept: it stays as it was, under its
 * banner, whose Retry loads the page of now.
 *
 * With no network, Next turns a refresh that fails into a load of the page, and the phone gives its
 * copy. So a small read goes first, and no answer means no draw. `left` is asked after it: the visitor
 * may be on another page by then.
 */
export async function drawAgain(router: { refresh: () => void }, left: () => boolean) {
  if (keptAt(window.location.pathname) !== null) return;
  if ((await networkAnswers()) && !left()) router.refresh();
}
