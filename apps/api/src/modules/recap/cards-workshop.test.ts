/**
 * The cards of the Workshops (rulings 1901, 1909, 1912): those somebody followed, and those somebody taught.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { bookedBy, followed, SPRING, taught } from './deeds.fixtures';
import {
  cardOf,
  type fighterTables,
  foughtNothing,
  kindsOf,
  readyOf,
  recapWorld,
} from './fighter.fixtures';
import { seat, session, teaches, workshop } from './recap.fixtures';

type Tables = ReturnType<typeof fighterTables>;

beforeEach(() => quietFailedCalls());

/** Léa at the Workshops, and nothing else. */
const answerOf = (change: (tables: Tables) => void) =>
  recapWorld((tables) => {
    foughtNothing(tables);
    change(tables);
  }).recapOf();

const HOUR = 3_600_000;
const cancelled = { status: 'cancelled' };

describe('the Workshops she followed', () => {
  it('says each with its instructors, and how long she practised among how many', async () => {
    const answer = await answerOf((tables) => {
      followed(tables);
      for (let n = 1; n <= 12; n += 1)
        tables.workshop_enrollments.rows.push(bookedBy(`p-${n}`, 's-rapier'));
    });
    expect(kindsOf(answer)).toEqual(['workshops', 'practice']);
    expect(cardOf(answer, 'workshops')?.workshops).toEqual([
      { title: 'Rapier basics', instructors: ['Paul Girard'] },
    ]);
    // Tom and the twelve.
    expect(cardOf(answer, 'practice')).toEqual({ kind: 'practice', ms: 2 * HOUR, others: 13 });
    expect(readyOf(answer).did).toMatchObject({ followed: 1, taught: 0 });
  });

  /** A second seat of hers in another Workshop, on 27 December in the morning. */
  const buckler = (tables: Tables, sessionOver: object = {}, by = workshop('w-second')) => {
    const morning = {
      starts_at: '2026-12-26T09:00:00Z',
      ends_at: '2026-12-26T10:30:00Z',
      ...sessionOver,
    };
    tables.workshop_enrollments.rows.push({
      ...seat(session('s-second', morning), { by }),
      status: 'confirmed',
    });
    if (by.id === 'w-rapier') return;
    tables.workshops.rows.push({
      id: by.id,
      title: 'Footwork',
      workshop_instructors: [
        { id: 'i-2', global_person_id: null, display_name: 'Tom Mercier' },
        { id: 'i-1', global_person_id: 'gp-iris', display_name: 'Iris Morel' },
      ],
    });
  };

  it('two of them, the first of the day first; a person in both sessions counts once', async () => {
    const answer = await answerOf((tables) => {
      followed(tables);
      buckler(tables);
      tables.workshop_enrollments.rows.push(bookedBy('p-tom', 's-second'));
    });
    expect(cardOf(answer, 'workshops')?.workshops).toEqual([
      { title: 'Footwork', instructors: ['Iris Morel', 'Tom Mercier'] },
      { title: 'Rapier basics', instructors: ['Paul Girard'] },
    ]);
    expect(cardOf(answer, 'practice')).toEqual({ kind: 'practice', ms: 3.5 * HOUR, others: 1 });
  });

  it('two sessions of one Workshop are one line, and both are practice', async () => {
    const answer = await answerOf((tables) => {
      followed(tables);
      buckler(tables, {}, workshop('w-rapier'));
    });
    expect(cardOf(answer, 'workshops')?.workshops).toHaveLength(1);
    expect(cardOf(answer, 'practice')?.ms).toBe(3.5 * HOUR);
    expect(readyOf(answer).did.followed).toBe(1);
  });

  it.each([
    ['a cancelled session', cancelled, workshop('w-second')],
    ['a draft Workshop', {}, workshop('w-second', { status: 'draft' })],
  ])('%s is in no card', async (_, over, by) => {
    const answer = await answerOf((tables) => {
      followed(tables);
      buckler(tables, over, by);
      tables.workshop_enrollments.rows.push(bookedBy('p-zoe', 's-second'));
    });
    expect(cardOf(answer, 'workshops')?.workshops).toHaveLength(1);
    expect(cardOf(answer, 'practice')).toEqual({ kind: 'practice', ms: 2 * HOUR, others: 1 });
  });

  it('a session where Tom was ticked by hand and she was not is in no card (ruling 1912)', async () => {
    const answer = await answerOf((tables) => {
      followed(tables);
      buckler(tables);
      tables.workshop_enrollments.rows.push(
        bookedBy('p-tom', 's-second', {
          checked_in_at: '2026-12-26T09:05:00Z',
          check_in_source: 'hand',
        }),
      );
    });
    expect(cardOf(answer, 'workshops')?.workshops).toEqual([
      { title: 'Rapier basics', instructors: ['Paul Girard'] },
    ]);
  });

  it('a session with no end is as long as its Workshop; with neither, there is no such card', async () => {
    const lasting = (duration_minutes: number | null) =>
      answerOf((tables) => {
        // The Event is over: a session of no known length then is too.
        tables.events.rows[0]!.status = 'completed';
        buckler(tables, { ends_at: null }, workshop('w-second', { duration_minutes }));
      });
    expect(cardOf(await lasting(90), 'practice')?.ms).toBe(1.5 * HOUR);
    expect(kindsOf(await lasting(null))).toEqual(['workshops']);
  });

  it('an instructor who hides their Workshops is not named (ruling 132)', async () => {
    const answer = await answerOf((tables) => {
      followed(tables);
      buckler(tables);
      tables.global_persons.rows.push({ id: 'gp-iris', hide_workshops_publicly: true });
    });
    expect(cardOf(answer, 'workshops')?.workshops).toEqual([
      { title: 'Footwork', instructors: ['Tom Mercier'] },
      { title: 'Rapier basics', instructors: ['Paul Girard'] },
    ]);
    expect(JSON.stringify(answer)).not.toContain('Iris');
  });

  it('a place on the waiting list is nobody there', async () => {
    const answer = await answerOf((tables) => {
      followed(tables);
      tables.workshop_enrollments.rows.push(
        bookedBy('p-zoe', 's-rapier', { status: 'waitlisted' }),
      );
    });
    expect(cardOf(answer, 'practice')?.others).toBe(1);
  });
});

describe('the Workshops she taught (ruling 1909)', () => {
  it('says each title, and how many people followed them', async () => {
    const answer = await answerOf((tables) => taught(tables));
    expect(readyOf(answer).cards).toEqual([
      { kind: 'taught', titles: ['Sword and buckler'], people: 2 },
    ]);
    expect(readyOf(answer).did).toMatchObject({ followed: 0, taught: 1 });
  });

  it('the people of the ones she followed are apart from the people of the ones she taught', async () => {
    const answer = await answerOf((tables) => {
      followed(tables);
      taught(tables);
    });
    expect(cardOf(answer, 'taught')?.people).toBe(2);
    expect(cardOf(answer, 'practice')?.others).toBe(1);
  });

  it('a person in two of her sessions counts once; a cancelled session counts nobody', async () => {
    const answer = await answerOf((tables) => {
      taught(tables, [session('s-buckler'), session('s-again'), session('s-off', cancelled)]);
      tables.workshop_enrollments.rows.push(
        bookedBy('p-tom', 's-again'),
        bookedBy('p-hugo', 's-again'),
        bookedBy('p-anna', 's-off'),
      );
    });
    expect(cardOf(answer, 'taught')?.people).toBe(3);
  });

  it.each([
    ['whose every session was cancelled', teaches([session('s-x', cancelled)], workshop('w-x'))],
    ['with no session', teaches([], workshop('w-x'))],
    ['of a draft', teaches([session('s-x')], workshop('w-x', { status: 'draft' }))],
    ['of another Event', teaches([session('s-x')], workshop('w-x', {}, SPRING))],
  ])('a Workshop %s is in no card', async (_, line) => {
    const answer = await answerOf((tables) => {
      taught(tables);
      tables.workshop_instructors.rows.push({ ...line });
      tables.workshops.rows.push({ id: 'w-x', title: 'Hidden', workshop_instructors: [] });
    });
    expect(cardOf(answer, 'taught')?.titles).toEqual(['Sword and buckler']);
    expect(readyOf(answer).did.taught).toBe(1);
  });
});
