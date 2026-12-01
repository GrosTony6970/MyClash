import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The database's own text must not reach a caller (rulings 1145, 1147). A 4xx is sent as it was
 * thrown, so `new BadRequestException(error.message)` puts the database's English, and any value
 * it repeats, on a screen. A failed call answers through `databaseFailed` (`database-failed.ts`),
 * and a failed file-store call through `storageFailed` (`storage-answer.ts`). No site does it any
 * more: a new one turns this test red, named by its file and line.
 *
 * A site is a 4xx exception whose first argument is an error's `.message`, or a template that
 * holds one; or an object whose `message:` is one, across lines. A 5xx is not a site: the exception
 * filter scrubs its body. Nor is a database function's own refusal or not-found (`P0001`,
 * `P0002`), whose words a migration wrote (`fighters/merge.service.ts`), nor an object whose
 * `message` is of something not named like an error (`refusal.message`: our own words).
 *
 * What it cannot see:
 * - an object form whose `message:` follows a nested object or a template that holds `}`: the
 *   pattern stops at the first `}`;
 * - an error under another name (`cause.message`, `(reason as Error).message`), or its text put in a
 *   variable first;
 * - a database's text in a 200 body, or in an `Error` that another place throws again as a 4xx;
 * - the sites that throw a plain `Error` with the database's text inside (363 when ruling 1151 was
 *   taken): their reply is a scrubbed 500, and the text reaches the log and Sentry alone. Ruling
 *   1151 leaves them.
 */

const SRC = path.resolve(__dirname, '..');

const FOUR_XX =
  'new (?!InternalServerError|ServiceUnavailable|BadGateway|GatewayTimeout|NotImplemented)\\w+Exception\\(\\s*';
/** Up to the first value of a template, when the text is one. */
const IN_TEMPLATE = '(?:`[^`]*?\\$\\{\\s*)?';
/** `error`, `err`, `e`, `readErr`, `insertError`, `res.error`. */
const ERROR_LIKE = '(?:[\\w.]+\\.)?(?:error|err|e|\\w+Err|\\w+Error)\\b';
const SITE = new RegExp(`${FOUR_XX}${IN_TEMPLATE}[\\w.]+\\??\\.message\\b`, 'g');
const OBJECT_SITE = new RegExp(
  `${FOUR_XX}\\{[^}]*?\\bmessage:\\s*${IN_TEMPLATE}${ERROR_LIKE}\\??\\.message\\b`,
  'g',
);

/** A function's own raise, said in a migration's words. */
const OWN_RAISE = /\.code === 'P000[12]'/;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

/** The line of each site in `source`. */
export function rawTextSites(source: string): number[] {
  const lines = source.split('\n');
  const found = [SITE, OBJECT_SITE].flatMap((form) =>
    [...source.matchAll(form)].map(({ index }) => source.slice(0, index).split('\n').length),
  );
  return found.filter((line) => !OWN_RAISE.test(lines[line - 1] ?? '')).sort((a, b) => a - b);
}

describe('the database’s text in a 4xx (ruling 1147)', () => {
  it('finds each shape of a site, and passes the helper, a 5xx and a function’s own raise', () => {
    const sample = [
      'if (error) throw new BadRequestException(error.message);',
      'throw new BadRequestException(res.error?.message ?? "Insert failed");',
      'throw new ConflictException(',
      '  error.message,',
      ');',
      'throw new BadRequestException(`Failed to load block: ${blockErr.message}`);',
      'throw entrantKindRefusal(e) ?? new BadRequestException(e.message);',
      "if (error.code === 'P0001') return new BadRequestException(error.message);",
      'if (error) throw databaseFailed("the read of pools", error);',
      'throw new InternalServerErrorException(`Export failed: ${error.message}`);',
      'throw new BadRequestException("A fixed sentence.");',
    ].join('\n');
    expect(rawTextSites(sample)).toEqual([1, 2, 3, 6, 7]);
  });

  it('finds the object form, across lines, of a thing named like an error', () => {
    const sample = [
      'throw new BadRequestException({ message: error.message, code: "x" });',
      'throw new ConflictException({',
      "  code: 'taken',",
      '  message: insertError?.message ?? "Insert failed",',
      '});',
      'throw new BadRequestException({',
      '  statusCode: 400,',
      '  message: `Failed to load: ${res.error.message}`,',
      '});',
      'return new BadRequestException({ message: readErr.message });',
      'throw new BadRequestException({ code: refusal.code, message: refusal.message });',
      'throw new ForbiddenException({ message: refused.message, code: "account_cannot_score" });',
      "throw new BadRequestException({ code: 'x', message: 'A fixed sentence.' });",
      'throw new InternalServerErrorException({ message: error.message });',
      "if (error.code === 'P0002') throw new NotFoundException({ message: error.message });",
    ].join('\n');
    expect(rawTextSites(sample)).toEqual([1, 2, 6, 10]);
  });

  it('no site in the API', () => {
    const files = walk(SRC);
    expect(files.length).toBeGreaterThan(500);
    const sites = files.flatMap((file) =>
      rawTextSites(readFileSync(file, 'utf8')).map(
        (line) => `${path.relative(SRC, file).replace(/\\/g, '/')}:${line}`,
      ),
    );
    expect(sites, 'a site answers with the database’s text: answer through databaseFailed').toEqual(
      [],
    );
  });
});
