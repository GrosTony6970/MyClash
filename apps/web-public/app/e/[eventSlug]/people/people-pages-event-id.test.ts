import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The people pages call the API with the Event's id (operator rulings 121a, 121b).
 *
 * Both sent the Event's SLUG where every route wants its id, so the search answered 400 and every
 * participant link said "Person not found"; the profile read also named a route that never
 * existed. The Follow button guessed "signed in" from httpOnly cookies it cannot read, so no tap
 * reached the server and a signed-out tap "saved locally" into a key nothing reads.
 *
 * This package's vitest does not compile TSX, so the pages are read as text.
 */
const read = (...path: string[]) => readFileSync(join(__dirname, ...path), 'utf8');

describe('the person page', () => {
  const source = read('[personId]', 'page.tsx');

  it('reads the profile and the schedule under the Event id', () => {
    expect(source).toContain(
      "const read = await fetchEventInfo(eventSlug, apiUrl, { credentials: 'include' });",
    );
    expect(source).toContain('const event = read.event;');
    expect(source).toContain('const people = `/api/v1/events/${event.id}/people/${personId}`;');
    expect(source).toContain('apiRequest<PersonProfile>(apiUrl, people)');
    expect(source).toContain('apiRequest<PersonSchedule>(apiUrl, `${people}/schedule`)');
  });

  it('follows, unfollows and joins as a guest under the Event id', () => {
    expect(source).toContain('`/api/v1/events/${eventId}/follows/${personId}`');
    expect(source).toContain('`/api/v1/events/${eventId}/follows`');
    expect(source).toContain(
      'await apiRequest(apiUrl, `/api/v1/events/${eventId}/guest-sessions`, {',
    );
    expect(source).toContain('body: { person_id: personId },');
    expect(source).not.toMatch(/api\/v1\/events\/\$\{eventSlug\}/);
  });

  it('flips Follow only on the server’s yes, and says why when it refuses', () => {
    expect(source).toContain('const refusal = followRefusal(result);');
    expect(source).toContain('if (refusal) toast.error(t(refusal));');
    expect(source).toContain('else setFollowing(!following);');
    expect(source).not.toContain('document.cookie');
    expect(source).not.toContain('localStorage');
  });

  it('tells a visitor who picks a name an account holds to sign in (ruling 265)', () => {
    expect(source).toMatch(
      /failureCode\(result\) === 'PERSON_HAS_ACCOUNT'\s+\? t\('publicApp\.people\.guestHasAccount'\)\s+: t\('publicApp\.people\.guestAccessError'\)/,
    );
    // Only the server's yes opens the schedule.
    expect(source).toMatch(
      /if \(result\.ok\) \{\s+(\/\/[^\n]*\s+)*forgetKept\(\);\s+(\/\/[^\n]*\s+)*settleSignOut\('guest'\);\s+(\/\/[^\n]*\s+)*thisPhoneIsOf\('guest'\);\s+(\/\/[^\n]*\s+)*window\.location\.assign\(`\/e\/\$\{eventSlug\}\/my-schedule`\);\s+return;/,
    );
  });

  it('offers neither door on a name an account holds: the sentence and "Sign in" (ruling 269)', () => {
    expect(source).toMatch(
      /\{viewerType !== 'claimed' && \(\s+<ThisIsMeCard\s+eventSlug=\{eventSlug\}\s+personId=\{profile\.id\}\s+hasAccount=\{profile\.hasAccount\}\s+offerGuestAccess=\{viewerType === 'anonymous'\}/,
    );
    const card = read('[personId]', 'ThisIsMeCard.tsx');
    // The account's card is drawn in place of the two doors.
    expect(card).toContain('if (hasAccount) return <HeldNameCard />;');
    const [, held, free] = card.split(
      /function HeldNameCard\(\) \{|export function ThisIsMeCard\(/,
    );
    expect(held).toContain("{t('publicApp.people.guestHasAccount')}");
    expect(held).toMatch(/<Link\s+href=\{loginHref\(here\)\}/);
    expect(held).not.toContain('claim?personId');
    expect(held).not.toContain('onGuestAccess');
    expect(free).toContain('claim?personId=${personId}');
    expect(free).toMatch(/\{offerGuestAccess && \(\s+<button/);
  });

  it('says "Person not found" only on a 404; any other failure says it failed', () => {
    // The branch must SET the failure, not only exist.
    expect(source).toMatch(
      /\} else if \(!\(profileRes\.kind === 'http' && profileRes\.status === 404\)\) \{\s*(\/\/[^\n]*\s*)*setLoadFailed\(true\);/,
    );
    expect(source).toMatch(
      /loadFailed\s*\?\s*t\('publicApp\.following\.personLoadError'\)\s*:\s*t\('publicApp\.following\.personNotFound'\)/,
    );
  });

  it('says it failed when the read of the EVENT failed, and "not found" when the Event is not there', () => {
    expect(source).toMatch(
      /if \(read\.kind === 'failed'\) setLoadFailed\(true\);\s+if \(read\.kind !== 'found'\) return;/,
    );
  });
});

describe('the people search page', () => {
  it('looks people up under the Event id', () => {
    const source = read('page.tsx');
    expect(source).toContain("fetchEventInfo(eventSlug, apiUrl, { credentials: 'include' })");
    expect(source).toContain('`${apiUrl}/api/v1/events/${eventId}/persons/lookup?q=');
    expect(source).not.toMatch(/api\/v1\/events\/\$\{eventSlug\}/);
  });
});
