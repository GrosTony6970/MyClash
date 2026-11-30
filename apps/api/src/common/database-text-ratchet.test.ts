import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The database's own text must not reach a caller (rulings 1145, 1147). A 4xx is sent as it was
 * thrown, so `new BadRequestException(error.message)` puts the database's English, and any value
 * it repeats, on a screen. A failed call answers through `databaseFailed` (`database-failed.ts`), and a failed file-store
 * call through `storageFailed` (`storage-answer.ts`).
 *
 * The sites that still do it are being moved, a module at a time. This ratchet counts them and
 * pins the count: a new site turns it red, and so does a moved one until the pin is lowered to the
 * new count. It never goes up.
 *
 * A site is a 4xx exception whose first argument is an error's `.message`, or a template that
 * holds one. A 5xx is not counted: the exception filter scrubs its body. Not counted either: a
 * database function's own refusal or not-found (`P0001`, `P0002`), whose words a migration wrote
 * (`fighters/merge.service.ts`).
 */

const SRC = path.resolve(__dirname, '..');

/** Every site still answering with the database's text. Lower it as sites move; never raise it. */
const PINNED_SITES = 215;

const SITE =
  /new (?!InternalServerError|ServiceUnavailable|BadGateway|GatewayTimeout|NotImplemented)\w+Exception\(\s*(?:`[^`]*?\$\{\s*)?[\w.]+\??\.message\b/g;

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
  const found: number[] = [];
  for (const match of source.matchAll(SITE)) {
    const line = source.slice(0, match.index).split('\n').length;
    if (!OWN_RAISE.test(lines[line - 1] ?? '')) found.push(line);
  }
  return found;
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

  it('holds the pinned count of sites in the API, never more', () => {
    const files = walk(SRC);
    expect(files.length).toBeGreaterThan(500);
    const sites = files.flatMap((file) =>
      rawTextSites(readFileSync(file, 'utf8')).map(
        (line) => `${path.relative(SRC, file).replace(/\\/g, '/')}:${line}`,
      ),
    );
    const why =
      sites.length > PINNED_SITES
        ? 'a new site answers with the database’s text: answer through databaseFailed'
        : `sites moved: lower PINNED_SITES to ${sites.length}`;
    expect(sites.length, why).toBe(PINNED_SITES);
  });
});
