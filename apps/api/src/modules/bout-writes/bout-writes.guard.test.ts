import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every write of Pool bouts goes through `BoutWritesService` (slice 9, ruling 1375; Call 17): it
 * re-checks the out entrants after the write, and a caller of the writer itself would skip that.
 * This scan reads every source file of the API (no test, no test double) for a call of one of the
 * five writers. A call is allowed in `bout-writes.service.ts`, which owns them, and on
 * `boutWrites`, which is that service. A new writer method is not seen here: it gets its wrapper
 * and its name in `WRITERS` by hand.
 */

const SRC = join(__dirname, '..', '..');
const OWNER = 'modules/bout-writes/bout-writes.service.ts';
const WRITERS = [
  'generatePools',
  'addPoolMember',
  'addPoolTeam',
  'removePoolMember',
  'createMatch',
  'prepareRound',
];
const CALL = new RegExp(`([\\w$.]*)\\.(${WRITERS.join('|')})\\(`, 'g');
const RECEIVERS = new Set(['boutWrites', 'this.boutWrites']);

/** The API's source files: tests and their doubles (fixtures, harnesses, `testing/`) left out. */
function sources(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'testing') sources(full, found);
    } else if (
      entry.name.endsWith('.ts') &&
      !/\.(test|spec|fixtures|harness)\.ts$/.test(entry.name)
    ) {
      found.push(full);
    }
  }
  return found;
}

/** `file:line receiver.writer(` for each call of a writer. */
function callsIn(file: string): Array<{ at: string; receiver: string; writer: string }> {
  const source = readFileSync(file, 'utf8');
  const path = relative(SRC, file).replace(/\\/g, '/');
  return [...source.matchAll(CALL)].map((match) => ({
    at: `${path}:${source.slice(0, match.index).split('\n').length}`,
    receiver: match[1]!,
    writer: match[2]!,
  }));
}

const calls = sources(SRC).flatMap(callsIn);

describe('the five writers of Pool bouts have one caller (Call 17)', () => {
  it('finds each writer called in its owner, so an empty scan cannot pass', () => {
    const owned = calls.filter((call) => call.at.startsWith(`${OWNER}:`)).map((c) => c.writer);
    expect([...new Set(owned)].sort()).toEqual([...WRITERS].sort());
  });

  it('calls a writer nowhere else but through `boutWrites`', () => {
    const strays = calls
      .filter((call) => !call.at.startsWith(`${OWNER}:`) && !RECEIVERS.has(call.receiver))
      .map((call) => `${call.at} ${call.receiver}.${call.writer}(`);
    expect(
      strays,
      'these call a Pool bout writer around BoutWritesService, so no out entrant is followed ' +
        'after the write: call this.boutWrites instead',
    ).toEqual([]);
  });
});
