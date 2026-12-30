import { describe, expect, it } from 'vitest';
import { CreateExchangeDto } from './matches.dto';

/**
 * The exact bodies the scoring pad posts — the app used live at an event.
 *
 * The pad fills every optional field with `?? null` for the ones an exchange
 * type does not use. Every exchange goes through the outbox, so
 * `apps/web-staff/src/offline/sync.ts` is the single post path and it builds
 * the body that way. Zod's `.optional()` accepts `undefined` only, so those
 * nulls made the schema reject a plain clean hit with a 400 — and `SyncEngine`
 * treated a 400 as terminal and DROPPED the entry. A referee's scored hit
 * vanished with nothing but a console warning.
 *
 * The old class-validator `@IsOptional()` allowed null as well as undefined, so
 * the Zod migration changed this contract without anyone noticing. These cases
 * are the pad's real payloads, copied field for field, so a future narrowing
 * fails here instead of in a venue.
 */
const schema = CreateExchangeDto.schema;

const base = {
  clientUuid: '7dde6260-3b74-4cee-9881-a71e5922bb89',
  sequence: 1,
  occurredAt: '2026-07-30T11:03:27.266Z',
  clockTimeMs: 0,
};

describe('CreateExchangeDto — the payloads the scoring pad actually sends', () => {
  it('accepts a clean hit, whose afterblow and no-exchange fields are null', () => {
    const result = schema.safeParse({
      ...base,
      type: 'clean',
      firstStrikerColor: 'red',
      firstStrikeValue: 2,
      afterblowValue: null,
      noExchangeReason: null,
    });
    expect(result.error?.issues ?? [], 'a clean hit must not be rejected').toEqual([]);
    expect(result.success).toBe(true);
  });

  it('accepts an afterblow, whose no-exchange reason is null', () => {
    const result = schema.safeParse({
      ...base,
      type: 'afterblow',
      firstStrikerColor: 'blue',
      firstStrikeValue: 2,
      afterblowValue: 1,
      noExchangeReason: null,
    });
    expect(result.success).toBe(true);
  });

  it('accepts a double, which carries no striker at all', () => {
    const result = schema.safeParse({
      ...base,
      type: 'double',
      firstStrikerColor: null,
      firstStrikeValue: null,
      afterblowValue: null,
      noExchangeReason: null,
    });
    expect(result.success).toBe(true);
  });

  it('accepts a no-exchange, whose strike fields are null', () => {
    const result = schema.safeParse({
      ...base,
      type: 'no_exchange',
      firstStrikerColor: null,
      firstStrikeValue: null,
      afterblowValue: null,
      noExchangeReason: 'other',
    });
    expect(result.success).toBe(true);
  });

  it('accepts a null clock position, which is what an unstarted clock reports', () => {
    const result = schema.safeParse({
      ...base,
      clockTimeMs: null,
      type: 'clean',
      firstStrikerColor: 'red',
      firstStrikeValue: 1,
      afterblowValue: null,
      noExchangeReason: null,
    });
    expect(result.success).toBe(true);
  });

  it('still rejects a value of the wrong type, not merely a null', () => {
    // Tolerating null must not become tolerating anything: the point is that
    // "absent" may be spelled two ways, not that the field stopped being typed.
    expect(schema.safeParse({ ...base, type: 'clean', firstStrikeValue: 'two' }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...base, type: 'clean', firstStrikerColor: 'green' }).success).toBe(
      false,
    );
    // `.strict()` still refuses a field nobody declared.
    expect(schema.safeParse({ ...base, type: 'clean', bogus: 1 }).success).toBe(false);
  });

  // Rulings 1183 and 1196: a pad of before sends no stamp, and a number no team has is cleared by
  // the service, never a 400 (a held hit holds the rest of its bout).
  it('takes a hit with no stamp as it is, and adds no key to it', () => {
    const body = { ...base, type: 'clean' };
    expect(schema.parse(body)).toEqual(body);
    expect(Object.keys(schema.parse(body)).sort()).toEqual(Object.keys(body).sort());
  });

  it.each([
    ['a row and a number', { teamSlotId: base.clientUuid, position: 1 }],
    ['a number alone', { teamSlotId: null, position: 3 }],
    ['a number no team has', { teamSlotId: base.clientUuid, position: 11 }],
    ['null', null],
  ])('takes a stamp: %s', (_, stamp) => {
    const body = { ...base, type: 'clean', redStamp: stamp, blueStamp: stamp };
    expect(schema.parse(body)).toEqual(body);
  });

  it.each([
    ['a row that is no id', { teamSlotId: 'anna', position: 1 }],
    ['half a number', { teamSlotId: null, position: 1.5 }],
    ['no number', { teamSlotId: base.clientUuid }],
    ['no row', { position: 1 }],
  ])('refuses a stamp of another shape: %s', (_, stamp) => {
    expect(schema.safeParse({ ...base, type: 'clean', redStamp: stamp }).success).toBe(false);
    expect(schema.safeParse({ ...base, type: 'clean', blueStamp: stamp }).success).toBe(false);
  });

  // Closing review B-M1: `onPisteOf` answers an `OnPiste`, which TypeScript passes as a stamp. Its
  // name and its removed mark are dropped; a 400 would hold the hit, and the hit holds its bout.
  it('takes a stamp that carries a name and a removed mark as its row and number', () => {
    const onPiste = { teamSlotId: base.clientUuid, position: 2, name: 'Anna', removed: false };
    const parsed = schema.parse({ ...base, type: 'clean', redStamp: onPiste, blueStamp: onPiste });
    expect(parsed.redStamp).toEqual({ teamSlotId: base.clientUuid, position: 2 });
    expect(parsed.blueStamp).toEqual({ teamSlotId: base.clientUuid, position: 2 });
    // The body around it is still strict.
    expect(schema.safeParse({ ...base, type: 'clean', name: 'Anna' }).success).toBe(false);
  });
});

/** A name never refuses a hit (0374): the pad would hold it, and the hit would hold its bout. */
describe('the targets of a hit', () => {
  const read = (firstStrikeTarget: unknown) => {
    const parsed = schema.safeParse({
      clientUuid: '3f0b6a52-7a0e-4a55-9b57-0c8f6f2d8a11',
      sequence: 1,
      type: 'clean',
      occurredAt: '2026-12-30T10:00:00.000Z',
      firstStrikeTarget,
    });
    return parsed.success ? parsed.data.firstStrikeTarget : 'refused';
  };

  it.each([
    ['Head', 'Head'],
    ['  Head ', 'Head'],
    ['', null],
    ['   ', null],
    [null, null],
    [undefined, undefined],
    ['x'.repeat(41), 'x'.repeat(40)],
    // Forty characters as the database counts them, not as JavaScript does.
    ['🤺'.repeat(41), '🤺'.repeat(40)],
    ['He\u0000ad', 'Head'],
    ['Head\ud83e', 'Head'],
  ])('reads %j as %j', (sent, saved) => {
    expect(read(sent)).toBe(saved);
  });
});
