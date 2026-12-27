import { describe, expect, it } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { overCapacityQuestion, tooFewSeatsQuestion } from './seat-questions';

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
      '13 of 12 seats of this session are taken. Zoe gets one more, and is told.',
    );
    expect(overCapacityQuestion(refused('workshop_session_full'), 'Zoe', fr)?.title).toBe(
      'Ajouter une place pour Zoe ?',
    );
    expect(overCapacityQuestion(refused('workshop_session_cancelled'), 'Zoe', t)).toBeNull();
  });
});
