import { ADMIN_ROUTE_WORDS } from '@myclash/i18n/admin-routes';

/**
 * Every route of the app, a named folder before a `[param]` one: `/org/lyon/events/new` is the page
 * that creates an Event, not the Event "new". `~` sorts after every character of a folder's name.
 */
const ROUTES = Object.keys(ADMIN_ROUTE_WORDS)
  .map((route) => ({ route, parts: route.split('/'), order: route.replaceAll('[', '~') }))
  .sort((a, b) => (a.order < b.order ? -1 : 1));

const groupsIn = (list: string) => list.split(' ').filter(Boolean);

const PAGE_GROUPS = new Set(Object.values(ADMIN_ROUTE_WORDS).flatMap(groupsIn));

/** The route of an address, as its pattern; null for an address no page answers (the 404 page). */
export function routeOf(path: string): string | null {
  const parts = path.replace(/(?<=.)\/$/, '').split('/');
  const found = ROUTES.find(
    (candidate) =>
      candidate.parts.length === parts.length &&
      candidate.parts.every((part, i) => part.startsWith('[') || part === parts[i]),
  );
  return found?.route ?? null;
}

/** The groups of words a route loads on top of `core`. */
export function groupsOfRoute(route: string | null): string[] {
  return groupsIn((route !== null && ADMIN_ROUTE_WORDS[route]) || '');
}

/** True for a group that some pages load and others do not. `core` is on every page. */
export const isPageGroup = (group: string): boolean => PAGE_GROUPS.has(group);
