// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  answer,
  button,
  closeProfile,
  dashboardOf,
  DASHBOARD,
  openProfile,
  page,
  PERSONAL_SPACE,
  press,
} from './fighter-profile-page.fixtures';

/**
 * Only a 404 says "no Fighter profile is linked to this account". Any other failed read is a fault:
 * Léa, who has a profile, must not be told to sign in with her claimed account, nor be offered rows
 * to claim.
 */
const ACCESS = 'Sign in with your claimed Fighter account to edit this profile.';
const FAILED = 'Could not load Fighter dashboard.';
const ROW = { id: 'p-1', name: 'Léa Probe', eventName: 'Probe Open' };
const oneRow = answer(200, { claimable: [ROW] });
const fault = answer(500, { status: 500, detail: 'Internal server error' });
const noProfile = answer(404, { status: 404, detail: 'No claimed Fighter profile linked' });
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((a) => a.textContent);

afterEach(closeProfile);

describe('the profile page when its profile does not come', () => {
  it('a 404 offers the rows to claim', async () => {
    await openProfile({ [DASHBOARD]: noProfile, [PERSONAL_SPACE]: oneRow });
    expect(page()).toContain('Probe Open');
    expect(button('Try again')).toBeUndefined();
  });

  it('a 404 with no row to claim points to the personal space', async () => {
    await openProfile({
      [DASHBOARD]: noProfile,
      [PERSONAL_SPACE]: answer(200, { claimable: [] }),
    });
    expect(page()).toContain(ACCESS);
    expect(button('Try again')).toBeUndefined();
  });

  it('a 500 says so and offers to try again: no claim path', async () => {
    const { asked } = await openProfile({ [DASHBOARD]: fault, [PERSONAL_SPACE]: oneRow });
    expect(alerts()).toEqual([FAILED]);
    expect(button('Try again')).toBeDefined();
    expect(page()).not.toContain(ACCESS);
    expect(page()).not.toContain('Probe Open');
    expect(asked).not.toContain(PERSONAL_SPACE);
  });

  it('no network says the same', async () => {
    await openProfile({ [PERSONAL_SPACE]: oneRow });
    expect(alerts()).toEqual([FAILED]);
    expect(button('Try again')).toBeDefined();
    expect(page()).not.toContain(ACCESS);
  });

  it('"Try again" loads the page', async () => {
    const routes = { [DASHBOARD]: fault };
    await openProfile(routes);
    routes[DASHBOARD] = answer(200, dashboardOf());
    await press('Try again');
    expect(document.querySelector<HTMLInputElement>('[aria-label="Display name"]')?.value).toBe(
      'Léa Probe',
    );
    expect(page()).not.toContain(FAILED);
  });

  it('a try that finds no profile then opens the claim path', async () => {
    const routes = { [DASHBOARD]: fault, [PERSONAL_SPACE]: oneRow };
    await openProfile(routes);
    routes[DASHBOARD] = noProfile;
    await press('Try again');
    expect(page()).toContain('Probe Open');
    expect(button('Try again')).toBeUndefined();
  });

  it('a login that ended and cannot be renewed still says to sign in', async () => {
    const signedOut = answer(401, { status: 401, detail: 'Invalid token' });
    await openProfile({
      [DASHBOARD]: signedOut,
      [PERSONAL_SPACE]: signedOut,
      'GET /api/v1/me': answer(200, { type: 'anonymous' }),
    });
    expect(page()).toContain(ACCESS);
    expect(button('Try again')).toBeUndefined();
  });
});
