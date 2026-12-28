import { apiRequest, type ApiFailure } from '@myclash/api-client';
import { getServerApiUrl } from './api-url';
import { readFailed } from './page-reads';

/** The API says there is none: an unknown address, or one that was taken away on purpose. */
const saysNone = (failure: ApiFailure): boolean =>
  failure.kind === 'http' && (failure.status === 404 || failure.status === 410);

const read = <T>(path: string) => apiRequest<T>(getServerApiUrl(), path, { cache: 'no-store' });

/**
 * What a public page is about, or null when there is none. A read that failed throws, so the error page
 * offers "Try again": an outage must not read as "this League does not exist". On the server only.
 */
export async function readOrNone<T>(path: string): Promise<T | null> {
  const result = await read<T>(path);
  if (result.ok) return result.data;
  if (saysNone(result)) return null;
  throw new Error(`The read of ${path} failed`);
}

/**
 * A part that a public page is still worth showing without. A read that failed marks the page
 * (`readFailed`), and `<PartsNotLoaded />` says it: an empty list alone would say "there is none".
 */
export async function readPart<T>(path: string): Promise<T | null> {
  const result = await read<T>(path);
  if (result.ok) return result.data;
  if (!saysNone(result)) readFailed();
  return null;
}
