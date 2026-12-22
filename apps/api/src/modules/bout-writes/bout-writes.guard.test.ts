import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every write of Pool bouts goes through `BoutWritesService` (slice 9, ruling 1375; Call 17): it
 * re-checks the out entrants after the write, and a caller of the writer itself would skip that.
 * This scan reads every source file of the API (no test, no test double) for a call of one of the
 * writers. A call is allowed in `bout-writes.service.ts`, which owns them, and on
 * `boutWrites`, which is that service. A new writer method is not seen here: it gets its wrapper
 * and its name in `WRITERS` by hand. A round's check (slice S7) is in the list too: it writes
 * nothing, but whoever asks it then writes through `BoutWritesService`, the one door of both.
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
  'checkPrepare',
  'drawRound',
  'checkDraw',
  'replaceSeat',
];
const CALL = new RegExp(`([\\w$.]*)\\.(${WRITERS.join('|')})\\(`, 'g');
const RECEIVERS = new Set(['boutWrites', 'this.boutWrites']);
/**
 * A writer called inside another writer that `BoutWritesService` wraps, each with its reason. The
 * draw of a pool round prepares the round first when nothing is prepared (bouts with no side): one
 * draw, followed once by `BoutWritesService.drawRound`.
 */
const INSIDE: Readonly<Record<string, string>> = {
  'modules/phases/pool-rounds/draw-round.service.ts this.prepare.prepareRound(':
    'the draw prepares its round first, inside the draw BoutWritesService wraps',
  'modules/phases/pool-rounds/draw-round.service.ts this.prepare.checkPrepare(':
    "the draw's check asks what that preparation would make, inside the check BoutWritesService wraps",
};

/** A door of another owner that has a writer's name, and writes no Pool bout: each with its reason. */
const NAMESAKES: Readonly<Record<string, string>> = {
  'modules/organizer-ai-assistant/team-draw-action.ts owners.teamDraw.checkDraw(':
    "a Team draw makes teams, before any Pool is drawn: its check is TeamDrawService's",
};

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

describe('the writers of Pool bouts have one caller (Call 17)', () => {
  it('finds each call allowed inside another writer, so the list cannot rot', () => {
    const found = new Set(
      calls.map((call) => `${call.at.replace(/:\d+$/, '')} ${call.receiver}.${call.writer}(`),
    );
    const allowed = Object.keys({ ...INSIDE, ...NAMESAKES });
    expect(allowed.filter((key) => !found.has(key))).toEqual([]);
  });

  it('finds each writer called in its owner, so an empty scan cannot pass', () => {
    const owned = calls.filter((call) => call.at.startsWith(`${OWNER}:`)).map((c) => c.writer);
    expect([...new Set(owned)].sort()).toEqual([...WRITERS].sort());
  });

  it('calls a writer nowhere else but through `boutWrites`', () => {
    const strays = calls
      .filter((call) => !call.at.startsWith(`${OWNER}:`) && !RECEIVERS.has(call.receiver))
      .map((call) => `${call.at} ${call.receiver}.${call.writer}(`)
      .filter((call) => !(call.replace(/:\d+ /, ' ') in { ...INSIDE, ...NAMESAKES }));
    expect(
      strays,
      'these call a Pool bout writer around BoutWritesService, so no out entrant is followed ' +
        'after the write: call this.boutWrites instead',
    ).toEqual([]);
  });
});
