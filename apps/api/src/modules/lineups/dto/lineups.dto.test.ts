import { describe, expect, it } from 'vitest';
import { problemOf } from '../../../common/api-exception.filter';
import { ZodOrClassValidationPipe } from '../../../common/zod-or-class-validation.pipe';
import { dto, FIRST, refusalOf } from '../lineups.fixtures';
import { CreateLineupDto, createLineupSchema } from './lineups.dto';

const without = (key: string) =>
  Object.fromEntries(Object.entries(dto()).filter(([name]) => name !== key));

/** What the pad receives for a body, through the API's own pipe. */
const answerOf = async (body: unknown) => {
  const pipe = new ZodOrClassValidationPipe({ whitelist: true, forbidNonWhitelisted: true });
  const meta = { type: 'body', metatype: CreateLineupDto } as const;
  const refused = await refusalOf(pipe.transform(body, meta));
  if (refused === null) return 'taken';
  const { statusCode, code } = problemOf(refused);
  return { statusCode, code };
};

describe('the body of a line-up', () => {
  it('is taken whole, a number with nobody named too', () => {
    expect(createLineupSchema.parse(dto())).toEqual(dto());
    const nobody = dto({ teamSlotId: null, position: 10, turn: 12 });
    expect(createLineupSchema.parse(nobody)).toEqual(nobody);
    const correction = dto({ rewrites: FIRST });
    expect(createLineupSchema.parse(correction)).toEqual(correction);
  });

  // 2b says this code in the referee's language: `pad.quarantine.lineupRefused`.
  it('of another shape is a 400 BAD_REQUEST, through the API’s own pipe', async () => {
    expect(await answerOf(dto())).toBe('taken');
    for (const body of [
      { ...dto(), bogus: 1 },
      without('sentAt'),
      without('teamSlotId'),
      without('clientUuid'),
      { ...dto(), rewrites: 'the tap before' },
    ]) {
      expect(await answerOf(body)).toEqual({ statusCode: 400, code: 'BAD_REQUEST' });
    }
  });

  // Closing review B-M2: the pad sends every optional field as an explicit null
  // (`web-staff/src/offline/sync.ts`); a 400 would hold the tap for good.
  it('takes `rewrites: null` as no correction, through the API’s own pipe', async () => {
    const plain = { ...dto(), rewrites: null };
    expect(await answerOf(plain)).toBe('taken');
    expect(createLineupSchema.parse(plain)).toEqual(plain);
  });

  // Slice 6, Call 15: duels 1 to 10, and the extra one after a level series. An old pad says none.
  it('takes a duel from 1 to 11, null and none, through the API’s own pipe', async () => {
    for (const body of [dto({ duel: 1 }), dto({ duel: 11 }), dto({ duel: null }), dto()]) {
      expect(await answerOf(body)).toBe('taken');
      expect(createLineupSchema.parse(body)).toEqual(body);
    }
  });

  it.each([
    ['duel 0', { duel: 0 }],
    ['duel 12', { duel: 12 }],
    ['half a duel', { duel: 1.5 }],
    ['turn 0', { turn: 0 }],
    ['half a turn', { turn: 1.5 }],
    ['number 0', { position: 0 }],
    ['number 11', { position: 11 }],
    ['no number', { position: null }],
    ['a row that is no id', { teamSlotId: 'anna' }],
    ['a team that is no id', { teamId: 'lyon' }],
    ['a time that is no time', { occurredAt: 'yesterday' }],
    ['a send that is no time', { sentAt: '10:00' }],
  ])('%s is refused', (_, over) => {
    expect(createLineupSchema.safeParse({ ...dto(), ...over }).success).toBe(false);
  });
});
