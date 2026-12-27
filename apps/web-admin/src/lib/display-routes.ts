/**
 * `/display/[matchId]` is the hall screen and `/display/wall/[eventId]` is the
 * control-room wall — both chromeless by definition (see
 * `docs/design/display-kiosk.md`): no footer of links, and no banner that asks to
 * accept the terms.
 *
 * Kept narrow rather than a blanket `^/display/` prefix: a prefix would
 * silently strip them off any future page that happens to live under
 * /display but is not a hall screen. A new projector surface should have to
 * name itself here.
 */
const DISPLAY_ROUTE = /^\/display\/(?:wall\/)?[^/]+\/?$/;

export const isDisplayRoute = (path: string | null): boolean =>
  path !== null && DISPLAY_ROUTE.test(path);
