import { describe, expect, it } from 'vitest';
import { groupsOfRoute, isPageGroup, routeOf } from './route-words';

/** Which page an address is, on the real map: the words of the wrong page would be loaded. */
describe('the route of an address', () => {
  it('a named folder comes before a [param] one', () => {
    expect(routeOf('/org/lyon/events/new')).toBe('/org/[slug]/events/new');
    expect(routeOf('/org/lyon/events/ev-1')).toBe('/org/[slug]/events/[eventId]');
    expect(routeOf('/org/lyon/events/ev-1/tournaments/new')).toBe(
      '/org/[slug]/events/[eventId]/tournaments/new',
    );
    expect(routeOf('/admin/organizations/7/edit')).toBe('/admin/organizations/[id]/edit');
  });

  it('the root, and an address with a slash at its end', () => {
    expect(routeOf('/')).toBe('/');
    expect(routeOf('/admin/')).toBe('/admin');
  });

  it('an address no page answers has no route, and loads the common words alone', () => {
    expect(routeOf('/org/lyon/no/such/page')).toBeNull();
    expect(routeOf('/nowhere')).toBeNull();
    expect(groupsOfRoute(null)).toEqual([]);
  });

  it('a page has the groups of the map', () => {
    expect(groupsOfRoute('/')).toEqual([]);
    expect(groupsOfRoute('/org/[slug]/events/[eventId]/swiss')).toContain('organizer.swiss');
    expect(isPageGroup('organizer.swiss')).toBe(true);
    // `common` is in core: it is on every page, so it is never late.
    expect(isPageGroup('common')).toBe(false);
  });
});
