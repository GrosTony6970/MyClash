import type { PipeTransform } from '@nestjs/common';
import { ZodValidationPipe } from 'nestjs-zod';
import { z } from 'zod';

/**
 * One key of the query string, validated: `@Query('force', QueryValue(queryFlag))`.
 *
 * A key read as `@Query('force') force: string` reaches the handler as whatever the client sent:
 * a repeated `?force=a&force=b` arrives as a list, and `.trim()` or `===` on it misbehaves (old-code
 * review finding B2, queries). The global pipe cannot help: the parameter's type is `String`. This
 * pipe refuses, 400, anything but one value of the schema; an absent key stays `undefined`.
 *
 * The value reaches the handler as before, as text: the handlers keep their own reading of it.
 */
export function QueryValue(schema: z.ZodType): PipeTransform {
  return new ZodValidationPipe(schema.optional());
}

/** A yes/no flag the handler compares to `'true'`. */
export const queryFlag = z.string().max(10);

/**
 * A whole number written in the query string (a limit, an offset, a year, a count), or empty:
 * several handlers read `?year=` as "no filter". A key whose handler reads other words too (a
 * Pool round, a window of hours) uses `queryText`.
 */
export const queryWholeNumber = z.string().regex(/^\d{0,9}$/, 'must be a whole number');

/** An id. */
export const queryUuid = z.uuid();

/** A short text: a status, a type, a locale, a date, a slug. */
export function queryText(max = 200): z.ZodString {
  return z.string().max(max);
}
