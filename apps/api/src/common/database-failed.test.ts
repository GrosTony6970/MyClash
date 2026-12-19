import { BadRequestException, Logger } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiExceptionFilter } from './api-exception.filter';
import {
  DATABASE_REFUSED_MESSAGE,
  SEQUENCE_TAKEN_MESSAGE,
  databaseFailed,
  isFailedRead,
  isUniqueViolation,
  logUniqueRefusal,
  pagedReadOrFault,
  sequenceTaken,
} from './database-failed';
import { OwnWordsError } from './log-reason';
import { PageReadFailed } from './read-every-row-by-id';

// A database message that repeats a value it was given: it must reach neither the caller nor a log.
const DB_TEXT = 'duplicate key value violates unique constraint "x" (anna@example.org)';

function dbError(code: string | undefined) {
  return { message: DB_TEXT, code, details: DB_TEXT, hint: DB_TEXT };
}

/** The problem+json body the real exception filter sends for `exception`. */
function answered(exception: unknown) {
  const send = vi.fn();
  const header = vi.fn(() => ({ send }));
  const status = vi.fn((_code: number) => ({ header, send }));
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', url: '/api/v1/test', headers: {} }),
      getResponse: () => ({ status }),
    }),
  } as unknown as ArgumentsHost;
  new ApiExceptionFilter().catch(exception, host);
  return { status: status.mock.calls[0]?.[0], body: send.mock.calls[0]?.[0] as unknown };
}

describe('databaseFailed: what a failed database call answers', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['23505', 'unique_violation (23505)'],
    ['23503', 'foreign_key_violation (23503)'],
    ['23514', 'check_violation (23514)'],
    ['22P02', 'invalid_text_representation (22P02)'],
    ['22001', 'string_data_right_truncation (22001)'],
    ['P0001', 'raise_exception (P0001)'],
    ['PGRST116', 'not_exactly_one_row (PGRST116)'],
  ])('a refusal (%s) is a 400 coded database_refused, in our words', (code, words) => {
    const answer = databaseFailed('the read of phases', dbError(code));
    expect(answer).toBeInstanceOf(BadRequestException);
    expect((answer as BadRequestException).getResponse()).toEqual({
      code: 'database_refused',
      message: DATABASE_REFUSED_MESSAGE,
    });
    expect(warn).toHaveBeenCalledWith(`the read of phases refused: ${words}`);
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'no code'],
    ['', 'no code'],
    ['08006', 'connection_failure (08006)'],
    ['57014', 'query_canceled (57014)'],
    ['53300', 'too_many_connections (53300)'],
    ['40001', 'serialization_failure (40001)'],
    ['42703', 'undefined_column (42703)'],
    ['42501', 'insufficient_privilege (42501)'],
    ['P0002', 'no_data_found (P0002)'],
    ['PGRST000', 'postgrest_connection_error (PGRST000)'],
    ['PGRST204', 'unknown_column (PGRST204)'],
    ['PGRST301', 'postgrest_jwt_error (PGRST301)'],
  ])('a fault (%s) is our own words, which the filter answers as a 500', (code, words) => {
    const answer = databaseFailed('the read of phases', dbError(code));
    expect(answer).toBeInstanceOf(OwnWordsError);
    expect(answer.message).toBe(`the read of phases: ${words}`);
    expect(error).toHaveBeenCalledWith(`the read of phases failed: ${words}`);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a null code (a typed answer with none) is a fault', () => {
    expect(databaseFailed('the read of phases', { code: null })).toBeInstanceOf(OwnWordsError);
  });

  it('the answered body of a refusal holds no database text, whole', () => {
    const { status, body } = answered(databaseFailed('the write of pools', dbError('23505')));
    expect(status).toBe(400);
    expect(body).toMatchObject({
      status: 400,
      detail: DATABASE_REFUSED_MESSAGE,
      code: 'database_refused',
    });
    expect(body).not.toHaveProperty('details');
    expect(JSON.stringify(body)).not.toMatch(/duplicate|anna|unique_violation|23505/);
  });

  it('the answered body of a fault is the scrubbed 500, whole', () => {
    const { status, body } = answered(databaseFailed('the read of pools', dbError('08006')));
    expect(status).toBe(500);
    expect(body).toMatchObject({ status: 500, detail: 'Internal server error' });
    expect(JSON.stringify(body)).not.toMatch(/duplicate|anna|connection_failure|08006|pools/);
  });

  it('no log line holds the database text', () => {
    databaseFailed('the read of pools', dbError('23505'));
    databaseFailed('the read of pools', dbError('08006'));
    const lines = [...warn.mock.calls, ...error.mock.calls].flat().join('\n');
    expect(lines).not.toMatch(/duplicate|anna/);
  });
});

describe('logUniqueRefusal: a unique key refused, and the caller answers in words of its own', () => {
  afterEach(() => vi.restoreAllMocks());
  const logged = (error: { code?: string; message?: string; details?: string }) => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    logUniqueRefusal('the fighter merge', error);
    return warn.mock.calls;
  };

  it('logs the key, which is a name of our schema, and no value', () => {
    const error = {
      code: '23505',
      message: 'duplicate key value violates unique constraint "global_persons_email_lower_idx"',
      details: 'Key (lower(email))=(anna@example.org) already exists.',
    };
    expect(logged(error)).toEqual([
      ['the fighter merge refused: unique_violation (23505), global_persons_email_lower_idx'],
    ]);
  });

  it.each([
    'duplicate key value violates "anna@example.org"',
    'duplicate key value violates unique constraint "anna@example.org"',
    undefined,
  ])('logs the code alone when no key is named (%s)', (message) => {
    expect(logged({ code: '23505', message })).toEqual([
      ['the fighter merge refused: unique_violation (23505)'],
    ]);
  });
});

describe('sequenceTaken: a pad entry whose number is taken (ruling 1148, call 6)', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is a 400 coded sequence_taken, in our words, logged as a refusal', () => {
    const { status, body } = answered(sequenceTaken('the write of exchanges'));
    expect(status).toBe(400);
    expect(body).toMatchObject({
      status: 400,
      detail: SEQUENCE_TAKEN_MESSAGE,
      code: 'sequence_taken',
    });
    expect(warn).toHaveBeenCalledWith(
      'the write of exchanges refused: the sequence is taken (23505)',
    );
  });
});

describe('pagedReadOrFault: a paged read whose page was refused', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers the rows of a read that went through', async () => {
    await expect(pagedReadOrFault('the read of teams', async () => [1, 2])).resolves.toEqual([
      1, 2,
    ]);
  });

  it('answers a refused page as databaseFailed in its own words, never fewer rows', async () => {
    const read = async () => {
      throw new PageReadFailed(DB_TEXT, '08006');
    };
    await expect(pagedReadOrFault('the read of teams', read)).rejects.toEqual(
      new OwnWordsError('the read of teams: connection_failure (08006)'),
    );
  });

  it('lets any other error through as it is', async () => {
    const other = new Error('A paged read got a row without an id');
    await expect(
      pagedReadOrFault('the read of teams', async () => {
        throw other;
      }),
    ).rejects.toBe(other);
  });
});

describe('isFailedRead: what databaseFailed answers, and nothing else', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a fault and a refusal are failed reads; a bug is not', () => {
    expect(isFailedRead(databaseFailed('the read of teams', { code: '57014' }))).toBe(true);
    expect(isFailedRead(databaseFailed('the read of teams', { code: '23505' }))).toBe(true);
    expect(isFailedRead(new TypeError('x is undefined'))).toBe(false);
    expect(isFailedRead(new Error('a bug'))).toBe(false);
  });
});

describe('isUniqueViolation', () => {
  it('asks the code, then the constraint when one is named', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isUniqueViolation({ code: '23505', message: 'of "a_key"' }, 'a_key')).toBe(true);
    expect(isUniqueViolation({ code: '23505', message: 'of "b_key"' }, 'a_key')).toBe(false);
    expect(isUniqueViolation({ code: '23505' }, 'a_key')).toBe(false);
    expect(isUniqueViolation({ code: '23503', message: 'duplicate a_key' }, 'a_key')).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });
});
