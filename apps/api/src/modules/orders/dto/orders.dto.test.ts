import { describe, expect, it } from 'vitest';
import { problemOf } from '../../../common/api-exception.filter';
import { ZodOrClassValidationPipe } from '../../../common/zod-or-class-validation.pipe';
import { dto, OTHER, PAIR, refusalOf } from '../orders.fixtures';
import { CreateOrdersDto, createOrdersSchema } from './orders.dto';

/** What the pad receives for a body, through the API's own pipe. */
const answerOf = async (body: unknown) => {
  const pipe = new ZodOrClassValidationPipe({ whitelist: true, forbidNonWhitelisted: true });
  const meta = { type: 'body', metatype: CreateOrdersDto } as const;
  const refused = await refusalOf(pipe.transform(body, meta));
  if (refused === null) return 'taken';
  const { statusCode, code } = problemOf(refused);
  return { statusCode, code };
};

const REFUSED = { statusCode: 400, code: 'BAD_REQUEST' };

describe('the body of the declared orders', () => {
  it('is taken whole: a pair, a pair that replaces one, a skip', async () => {
    for (const body of [dto(), dto({ replaces: OTHER }), { clientUuid: PAIR, skip: true }]) {
      expect(await answerOf(body)).toBe('taken');
      expect(createOrdersSchema.parse(body)).toEqual(body);
    }
  });

  // The pad sends every optional field as an explicit null (`web-staff/src/offline/sync.ts`).
  it('takes `replaces: null` as no replacement', async () => {
    expect(await answerOf({ ...dto(), replaces: null })).toBe('taken');
  });

  it('takes `skip: null` beside a pair, and `teams: null` beside a skip, each as absent', async () => {
    const pair = { ...dto(), skip: null, replaces: null };
    const skip = { clientUuid: PAIR, teams: null, skip: true, replaces: null };
    expect(await answerOf(pair)).toBe('taken');
    expect(await answerOf(skip)).toBe('taken');
  });

  it('with both the teams and the skip, or neither, is a 400 BAD_REQUEST', async () => {
    expect(await answerOf({ ...dto(), skip: true })).toEqual(REFUSED);
    expect(await answerOf({ clientUuid: PAIR })).toEqual(REFUSED);
    expect(await answerOf({ clientUuid: PAIR, teams: null, skip: null })).toEqual(REFUSED);
  });

  it.each([
    ['another key', { bogus: 1 }],
    ['no pad id', { clientUuid: undefined }],
    ['one team', { teams: dto().teams!.slice(0, 1) }],
    ['three teams', { teams: [...dto().teams!, dto().teams![0]!] }],
    ['a skip that is false', { teams: undefined, skip: false }],
    ['a replacement that is no id', { replaces: 'the pair before' }],
  ])('with %s is a 400 BAD_REQUEST', async (_, over) => {
    expect(await answerOf({ ...dto(), ...over })).toEqual(REFUSED);
  });

  it.each([
    ['number 0', { position: 0, teamSlotId: null }],
    ['number 11', { position: 11, teamSlotId: null }],
    ['half a number', { position: 1.5, teamSlotId: null }],
    ['a row that is no id', { position: 1, teamSlotId: 'anna' }],
    ['no row key', { position: 1 }],
    ['another key', { position: 1, teamSlotId: null, name: 'Anna' }],
  ])('a place with %s is refused', (_, place) => {
    const [lyon, paris] = dto().teams!;
    const body = { ...dto(), teams: [{ ...lyon!, places: [place] }, paris] };
    expect(createOrdersSchema.safeParse(body).success).toBe(false);
  });

  it('refuses an order of no place, and of eleven', () => {
    const [lyon, paris] = dto().teams!;
    const place = { position: 1, teamSlotId: null };
    for (const places of [[], Array.from({ length: 11 }, () => place)]) {
      const body = { ...dto(), teams: [{ ...lyon!, places }, paris] };
      expect(createOrdersSchema.safeParse(body).success).toBe(false);
    }
  });
});
