import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import type { Translator } from '@myclash/next-i18n/client';
import { rosterAddedWords, rosterAddRefusal } from './roster-add';

/**
 * What "Add a person" says (operator rulings 535, 536). Who it offers:
 * `src/lib/event-person-search.test.ts`.
 */

/** Says the key and its values, so a test reads which sentence was picked. */
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as Translator;

const refusal = (code: string | null, status = 409): ApiFailure => ({
  kind: 'http',
  status,
  code,
  detail: 'English sentence of the server',
  details: null,
  validationErrors: null,
});

describe('what an add says', () => {
  it('names the seat, or the place on the waiting list (536)', () => {
    expect(rosterAddedWords({ name: 'Léa Martin', status: 'confirmed' }, t)).toBe(
      'organizer.workshopsPage.add.seat {"name":"Léa Martin"}',
    );
    expect(rosterAddedWords({ name: 'Léa Martin', status: 'waitlisted', position: 3 }, t)).toBe(
      'organizer.workshopsPage.add.waitlisted {"name":"Léa Martin","position":3}',
    );
  });

  it.each([
    ['WORKSHOP_ALREADY_BOOKED', 'otherSession'],
    ['INSTRUCTOR_SELF_ENROLLMENT', 'teaches'],
    ['WORKSHOP_BOOKING_REFUSED', 'refused'],
    ['WORKSHOP_SESSION_CANCELLED', 'sessionCancelled'],
    ['PERSON_NOT_IN_EVENT', 'notInEvent'],
    ['WORKSHOP_FULL', 'full'],
    ['NOT_FOUND', 'sessionGone'],
  ])('says a %s refusal in its own words, never the server English', (code, key) => {
    expect(rosterAddRefusal(refusal(code), t)).toBe(`organizer.workshopsPage.add.${key}`);
  });

  it('leaves any other failure to the shared wording', () => {
    expect(rosterAddRefusal(refusal(null, 500), t)).toBe('organizer.workshopsPage.add.failed');
  });
});
