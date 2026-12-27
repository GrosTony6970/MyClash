import { BadRequestException, Logger } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { createClient, StorageApiError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiExceptionFilter } from './api-exception.filter';
import { OwnWordsError } from './log-reason';
import { STORAGE_REFUSED_MESSAGE, storageFailed, storageGaveNoAnswer } from './storage-answer';

describe('storageGaveNoAnswer', () => {
  it('is true for what the real library returns when nobody answers', async () => {
    const { error } = await createClient('http://127.0.0.1:1', 'key').storage.getBucket('b');
    expect(storageGaveNoAnswer(error)).toBe(true);
  });

  it('is true for a body that the storage timeout stopped mid-read', () => {
    const stopped = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    expect(storageGaveNoAnswer(stopped)).toBe(true);
  });

  it.each([
    ['an answer storage gave', new StorageApiError('Bucket not found', 404, '404')],
    ['a body cut mid-read, about one object', new TypeError('terminated')],
    ['a plain error object', { message: 'Bucket not found' }],
    ['no error', null],
  ])('is false for %s', (_label, error) => {
    expect(storageGaveNoAnswer(error)).toBe(false);
  });
});

// A store message that repeats what the file is: it must reach neither the caller nor a log.
const STORE_TEXT = 'mime type image/gif is not supported (anna-logo.gif)';

/**
 * What storage-js returns for storage-api's answer: HTTP 400 for every error that is not a 500,
 * the real number in the body's `statusCode`, the name in its `code`.
 */
function answer(statusCode: string, code: string, status = 400) {
  return new StorageApiError(STORE_TEXT, status, statusCode, 'storage', code);
}

/** The problem+json body the real exception filter sends for `exception`. */
function answered(exception: unknown) {
  const send = vi.fn();
  const header = vi.fn(() => ({ send }));
  const status = vi.fn((_code: number) => ({ header, send }));
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'POST', url: '/api/v1/test', headers: {} }),
      getResponse: () => ({ status }),
    }),
  } as unknown as ArgumentsHost;
  new ApiExceptionFilter().catch(exception, host);
  return { status: status.mock.calls[0]?.[0], body: send.mock.calls[0]?.[0] as unknown };
}

describe('storageFailed: what a failed file-store call answers', () => {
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
    ['413', 'EntityTooLarge'],
    ['415', 'InvalidMimeType'],
    ['409', 'KeyAlreadyExists'],
    ['409', 'ResourceAlreadyExists'],
  ])('a refusal the file caused (%s %s) is a 400 coded storage_refused', (statusCode, code) => {
    const refusal = storageFailed('the upload of a club logo', answer(statusCode, code));
    expect(refusal).toBeInstanceOf(BadRequestException);
    expect((refusal as BadRequestException).getResponse()).toEqual({
      code: 'storage_refused',
      message: STORAGE_REFUSED_MESSAGE,
    });
    expect(warn).toHaveBeenCalledWith(`the upload of a club logo refused: ${code} (${statusCode})`);
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    ['our key', answer('400', 'InvalidJWT')],
    ['the bucket policy', answer('403', 'AccessDenied')],
    ['our setup', answer('404', 'NoSuchBucket')],
    ['the store’s own trouble', answer('500', 'InternalError', 500)],
  ])('a fault (%s) is our own words, which the filter answers as a 500', (_label, failure) => {
    const fault = storageFailed('the upload of a club logo', failure);
    const reason = `${failure.code} (${failure.statusCode})`;
    expect(fault).toBeInstanceOf(OwnWordsError);
    expect(fault.message).toBe(`the upload of a club logo: ${reason}`);
    expect(error).toHaveBeenCalledWith(`the upload of a club logo failed: ${reason}`);
    expect(warn).not.toHaveBeenCalled();
  });

  it('no answer at all (the real library, nobody listening) is a fault with no code', async () => {
    const { error: noAnswer } = await createClient('http://127.0.0.1:1', 'key')
      .storage.from('b')
      .upload('a.png', Buffer.from('png'));
    expect(noAnswer).toBeTruthy();
    const fault = storageFailed('the upload of a club logo', noAnswer!);
    expect(fault).toBeInstanceOf(OwnWordsError);
    expect(fault.message).toBe('the upload of a club logo: no code');
  });

  it('the answered body of a refusal holds no store text, whole', () => {
    const { status, body } = answered(
      storageFailed('the upload of a club logo', answer('415', 'InvalidMimeType')),
    );
    expect(status).toBe(400);
    expect(body).toMatchObject({
      status: 400,
      detail: STORAGE_REFUSED_MESSAGE,
      code: 'storage_refused',
    });
    expect(JSON.stringify(body)).not.toMatch(/mime|gif|anna|InvalidMimeType|\b415\b/);
  });

  it('the answered body of a fault is the scrubbed 500, whole', () => {
    const { status, body } = answered(
      storageFailed('the upload of a club logo', answer('403', 'AccessDenied')),
    );
    expect(status).toBe(500);
    expect(body).toMatchObject({ status: 500, detail: 'Internal server error' });
    expect(JSON.stringify(body)).not.toMatch(/mime|gif|anna|AccessDenied|403|logo/);
  });

  it('no log line holds the store text', () => {
    storageFailed('the upload of a club logo', answer('413', 'EntityTooLarge'));
    storageFailed('the upload of a club logo', answer('403', 'AccessDenied'));
    const lines = [...warn.mock.calls, ...error.mock.calls].flat().join('\n');
    expect(lines).not.toMatch(/mime|gif|anna/);
  });
});
