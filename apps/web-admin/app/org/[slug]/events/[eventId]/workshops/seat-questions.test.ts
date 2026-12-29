import { describe, expect, it } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import {
  nextOnWaitlist,
  overCapacityQuestion,
  removeQuestion,
  tooFewSeatsQuestion,
} from './seat-questions';

const t = createTranslator(getMessages('en')) as never;
const fr = createTranslator(getMessages('fr')) as never;

describe('tooFewSeatsQuestion', () => {
  const sessions = [{ confirmedCount: 9 }, { confirmedCount: 12 }, { confirmedCount: 3 }];

  it('asks when a session holds more people than the new capacity, with the fullest one', () => {
    expect(tooFewSeatsQuestion(10, sessions, t)?.description).toContain(
      '12 people have a seat in one session, for a capacity of 10.',
    );
    expect(tooFewSeatsQuestion(12, sessions, t)).toBeNull();
    expect(tooFewSeatsQuestion(1, [], t)).toBeNull();
  });

  it('does not count a cancelled session', () => {
    expect(tooFewSeatsQuestion(5, [{ confirmedCount: 12, status: 'cancelled' }], t)).toBeNull();
  });
});

describe('removeQuestion (UX U38)', () => {
  const entry = (id: string, status: string, waitlistPosition: number | null = null) => ({
    ...{ id, status, waitlistPosition },
  });
  const roster = [
    entry('tom', 'confirmed'),
    entry('ana', 'waitlisted', 2),
    entry('zoe', 'waitlisted', 1),
  ];

  it('names the person, and who gets the seat', () => {
    expect(nextOnWaitlist(roster[0]!, roster)?.id).toBe('zoe');
    expect(removeQuestion('Tom', 'Zoe', t)).toMatchObject({
      title: 'Remove Tom?',
      description: 'Zoe is first on the waitlist, and gets the seat when one is free.',
    });
  });

  it('gives no seat away for somebody who waits, nor when nobody does', () => {
    expect(nextOnWaitlist(roster[1]!, roster)).toBeNull();
    expect(nextOnWaitlist(roster[0]!, [roster[0]!])).toBeNull();
    expect(removeQuestion('Tom', null, t)).not.toHaveProperty('description');
  });
});

describe('overCapacityQuestion', () => {
  const refused = (code: string) =>
    ({
      ok: false,
      kind: 'http',
      status: 409,
      detail: null,
      code,
      details: { taken: 13, capacity: 12 },
    }) as never;

  it('asks for a full session only, in both languages', () => {
    expect(overCapacityQuestion(refused('workshop_session_full'), 'Zoe', t)?.description).toBe(
      '13 of 12 seats of this session are taken. Zoe gets one more.',
    );
    expect(overCapacityQuestion(refused('workshop_session_full'), 'Zoe', fr)?.title).toBe(
      'Ajouter une place pour Zoe ?',
    );
    expect(overCapacityQuestion(refused('workshop_session_cancelled'), 'Zoe', t)).toBeNull();
  });
});
