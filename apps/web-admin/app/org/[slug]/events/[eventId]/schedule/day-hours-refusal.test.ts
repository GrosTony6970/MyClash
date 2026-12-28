import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { dayToExtend } from './day-hours-refusal';
import { ScheduleMutationError, refusalText } from './schedule-mutations';

const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));
const refused = (details: Record<string, unknown>, code = 'day_hours_not_empty') => {
  const failure: ApiFailure = {
    kind: 'http',
    status: 409,
    detail: 'An English sentence.',
    code,
    details,
    validationErrors: null,
  };
  return new ScheduleMutationError('409', '/programme/config', failure);
};

describe('new hours that would leave something outside (ruling 1876)', () => {
  const outside = [
    { dayIndex: 0, bouts: 3, bars: 1, sessions: 0, breaks: 0 },
    { dayIndex: 1, bouts: 0, bars: 0, sessions: 2, breaks: 1 },
  ];

  it('say what is there, day by day', () => {
    expect(refusalText(refused({ outside }), en)).toBe(
      'These hours are not saved yet: something is planned outside them. Day 1: matches (3), programme bars (1). Day 2: Workshop sessions (2), Workshop breaks (1). Move these first, then try again.',
    );
    expect(refusalText(refused({ outside }), fr)).toBe(
      'Ces heures ne sont pas encore enregistrées : quelque chose est prévu en dehors. Jour 1 : matchs (3), blocs du programme (1). Jour 2 : sessions d’atelier (2), pauses des ateliers (1). Déplacez-les d’abord, puis réessayez.',
    );
  });

  it('keep the words of the API when the facts do not read', () => {
    expect(refusalText(refused({ outside: [{ dayIndex: 0 }] }), en)).toBe('An English sentence.');
  });
});

describe('something placed outside the hours of its day (ruling 1877)', () => {
  it('says the hours of that day, and where it would have been', () => {
    const facts = { hours: { start: '08:00', end: '19:00' }, from: '18:51', to: '19:01' };
    expect(refusalText(refused(facts, 'outside_day_hours'), en)).toBe(
      'That day runs from 08:00 to 19:00, and this would run from 18:51 to 19:01. Choose another time, or change the hours of the day in the schedule planner.',
    );
    expect(refusalText(refused(facts, 'outside_day_hours'), fr)).toBe(
      'Cette journée va de 08:00 à 19:00, et ceci irait de 18:51 à 19:01. Choisissez une autre heure, ou changez les heures de la journée dans le planificateur.',
    );
  });
});

describe('what the board offers then', () => {
  const offer = (hold: object, code = 'outside_day_hours') =>
    dayToExtend(
      refused({ dayIndex: 1, hours: { start: '09:00', end: '16:00' }, hold }, code).failure,
    );

  it('is the end or the start that lets it in, on that day', () => {
    expect(offer({ start: '09:00', end: '17:00' })).toEqual({ dayIndex: 1, end: '17:00' });
    expect(offer({ start: '08:00', end: '16:00' })).toEqual({ dayIndex: 1, start: '08:00' });
    expect(offer({ start: '08:00', end: '17:00' })).toEqual({
      dayIndex: 1,
      start: '08:00',
      end: '17:00',
    });
  });

  it('is nothing for another refusal, or with no hour to change', () => {
    expect(offer({ start: '09:00', end: '17:00' }, 'piste_busy')).toBeNull();
    expect(offer({ start: '09:00', end: '16:00' })).toBeNull();
  });
});
