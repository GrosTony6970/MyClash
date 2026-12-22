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
 * A site is a 4xx exception whose first argument is an error's text, or a template that holds one;
 * or an object whose `message:` is one, across lines. An error's text is its `.message` (`?.`, `!.`,
 * `['message']`, a cast, `e instanceof Error ? e.message`), its `.details` or `.hint`, or
 * `String(error)`. A 5xx is not a site: the exception filter scrubs its body. Nor is a database function's own refusal or not-found (`P0001`,
 * `P0002`), whose words a migration wrote (`fighters/merge.service.ts`), nor an object whose
 * `message` is of something not named like an error (`refusal.message`: our own words).
 *
 * What it cannot see:
 * - an object form whose `message:` follows a nested object or a template that holds `}`: the
 *   pattern stops at the first `}`;
 * - in the object form, and for `.details`, `.hint` and `String()`, an error under another name
 *   with no cast (`cause.message`);
 * - an error's text put in a variable first, or handed to a helper that makes the exception
 *   (`refused(err.message)`);
 * - a database's text in a 200 body: a stored row a screen reads back (`storedReason` owns what such a
 *   row may hold), or an `Error` that another place throws again as a 4xx;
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
/** `.message`, `?.message`, `!.message`, `['message']`. */
const MESSAGE = `[!?]*(?:\\.message\\b|\\[['"]message['"]\\])`;
/** Anything said to be an error: `(reason as Error)`, `e instanceof Error ? e`. */
const SAID_ERROR = '(?:\\([\\w.]+ as \\w*Error\\)|[\\w.]+ instanceof \\w*Error\\s*\\?\\s*[\\w.]+)';
/** The text of `thing`, or of anything said to be an error: its message, or what else is text. */
const textOf = (thing: string) =>
  `(?:(?:${SAID_ERROR}|${thing})${MESSAGE}` +
  `|${ERROR_LIKE}[!?]*\\.(?:details|hint)\\b|String\\(\\s*${ERROR_LIKE}\\s*\\))`;
const SITE = new RegExp(`${FOUR_XX}${IN_TEMPLATE}${textOf('[\\w.]+')}`, 'g');
const OBJECT_SITE = new RegExp(
  `${FOUR_XX}\\{[^}]*?\\bmessage:\\s*${IN_TEMPLATE}${textOf(ERROR_LIKE)}`,
  'g',
);

/** A site whose error is our own engine's, and no call runs inside its `try`: one site in each. */
const OUR_WORDS = [
  // The bracket generator's refusal of a size.
  'modules/phases/bracket-shape.ts',
  // The standings engine's refusal of an organiser's formula.
  'modules/pool-standings/ruleset-scores.ts',
];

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

/**
 * Where an error's text decides: `error.message.includes(…)`, `/duplicate/.test(error.message)`. The
 * text changes with the server and its language, and the test double says what it likes; the code does
 * neither. A line that asks the code too is right: the text then only says which constraint, or which
 * of a function's own words (`P0001`).
 *
 * What it cannot see: a decision that runs over two lines, and one that asks the code beside an `||`
 * (`error.code === 'x' && a || /unique/.test(error.message)`).
 */
const DECIDES_BY_TEXT = new RegExp(
  `${ERROR_LIKE}[!?]*\\.message\\??\\.(?:includes|match|startsWith|indexOf|toLowerCase)\\b` +
    `|\\.test\\(\\s*${ERROR_LIKE}[!?]*\\.message\\b`,
);
const ASKS_THE_CODE = /\.code === [^|]*&&/;

export function textDecisions(source: string): number[] {
  return source
    .split('\n')
    .flatMap((line, i) => (DECIDES_BY_TEXT.test(line) && !ASKS_THE_CODE.test(line) ? [i + 1] : []));
}

/**
 * Not a database's text, or a function's own words under a code asked elsewhere: how many sites each
 * file holds, so a new one in a file listed here is seen too.
 */
const TEXT_IS_THE_ANSWER: Record<string, number> = {
  'common/entrant-kind-refusal.ts': 1, // a trigger's own words, after its P0001
  'common/fastify-adapter-options.ts': 1, // the server's own refusal of a body
  'common/storage-bucket.ts': 1, // the file store, which has no such code
  'modules/clubs/clubs.service.ts': 1, // the file store
  'modules/leagues/leagues.service.ts': 1, // the file store
  'modules/teams/team-member-refusals.ts': 1, // a function's own words, after its P0001
  'modules/workshops/workshop-instructor-photo.ts': 2, // the file store
};

describe('a refusal decided by the database’s text', () => {
  it('finds it, and passes one that asks the code', () => {
    const sample = [
      "if (error.message.includes('duplicate')) throw new ConflictException('taken');",
      "if (error?.message?.includes('unique')) {",
      'if (/duplicate key|unique/i.test(pendingError.message)) {',
      "const taken = error.code === '23505' || /unique/.test(error.message);",
      "return error.code === '23505' && error.message.includes(KEY);",
      "if (refusal.message.includes('x')) return;",
    ].join('\n');
    // The fourth asks the code OR the text: the text alone still decides.
    expect(textDecisions(sample)).toEqual([1, 2, 3, 4]);
  });

  it('no site in the API', () => {
    const found = walk(SRC).flatMap((full): Array<[string, number]> => {
      const sites = textDecisions(readFileSync(full, 'utf8')).length;
      return sites > 0 ? [[path.relative(SRC, full).replace(/\\/g, '/'), sites]] : [];
    });
    expect(Object.fromEntries(found), 'ask the code: isUniqueViolation').toEqual(
      TEXT_IS_THE_ANSWER,
    );
  });
});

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

  it('finds the other shapes of an error’s text', () => {
    const sample = [
      'throw new BadRequestException(error!.message);',
      "throw new BadRequestException(error['message']);",
      'throw new BadRequestException(`Not placed: ${(first.reason as Error).message}`);',
      "throw new BadRequestException(e instanceof Error ? e.message : 'x');",
      'throw new BadRequestException(error.details);',
      'throw new ConflictException(`Refused: ${res.error?.hint}`);',
      'throw new BadRequestException(String(err));',
      'throw new BadRequestException({ code: "x", message: (error as Error).message });',
      "throw new BadRequestException({ message: err instanceof Error ? err.message : 'x' });",
      'throw new BadRequestException({ message: String(error) });',
      'throw new BadRequestException({ message: `Not placed: ${(first.reason as Error).message}` });',
      'throw new BadRequestException(String(dto.size));',
      'throw new BadRequestException(refusal.details);',
      'throw new InternalServerErrorException(String(err));',
    ].join('\n');
    expect(rawTextSites(sample)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('no site in the API', () => {
    const files = walk(SRC);
    expect(files.length).toBeGreaterThan(500);
    const found = files.flatMap((full) => {
      const file = path.relative(SRC, full).replace(/\\/g, '/');
      return rawTextSites(readFileSync(full, 'utf8')).map((line) => ({ file, line }));
    });
    const ours = found.filter(({ file }) => OUR_WORDS.includes(file));
    expect(ours.map(({ file }) => file).sort()).toEqual(OUR_WORDS);
    const sites = found
      .filter(({ file }) => !OUR_WORDS.includes(file))
      .map(({ file, line }) => `${file}:${line}`);
    expect(sites, 'a site answers with the database’s text: answer through databaseFailed').toEqual(
      [],
    );
  });
});
