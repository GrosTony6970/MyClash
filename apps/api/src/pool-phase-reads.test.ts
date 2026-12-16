import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The Pool phases of a Tournament are read in ONE place: `modules/phases/pool-phases.ts`
 * (`poolPhasesOf`). A Tournament has one Pool phase per pool round (0313). A read that asks for
 * "the" Pool phase takes the first round it meets, or fails on two rows and calls it none, and a
 * table that mixes two rounds shows the same Fighter twice: in silence, with every test green.
 *
 * This test reads `apps/api/src` as text and refuses, outside `pool-phases.ts`:
 *   - `.eq('type', 'pool')`, and `.in('type', …)` with a pool in it;
 *   - `type === 'pool'` (or `['type'] === 'pool'`) in a file that reads `phases`.
 * A file that reads every Pool phase as a list, with every other phase, is allowed with its reason
 * and its exact number of such lines: one more line there is red too. An allowed file that no
 * longer holds them is red as well, so the list cannot rot.
 */
const SRC = join(__dirname);
const OWNER = 'modules/phases/pool-phases.ts';

const PATTERNS = [
  /\.eq\(\s*'type',\s*'pool'\s*\)/,
  /\.in\(\s*'type',[^)]*'pool'/,
  /\btype\s*===\s*'pool'|\['type'\]\s*===\s*'pool'/,
];
const READS_PHASES = /from\(\s*'phases'\s*\)/;

/** File → how many of its lines match, and why it may read the Pool phases its own way. */
const LIST_READERS: Readonly<Record<string, { lines: number; why: string }>> = {
  'modules/events/events.service.ts': {
    lines: 2,
    why: 'the dashboard and the Tournament list sort every phase of many Tournaments by type',
  },
  'modules/format-progress/format-progress.service.ts': {
    lines: 1,
    why: "the format's last part is found among every phase of the Tournament, read once per bout end",
  },
  'modules/matches/match-auto-lock.service.ts': {
    lines: 1,
    why: 'the timed scan reads every phase of the running Tournaments',
  },
  'modules/matches/out-bouts.ts': {
    lines: 1,
    why: "a Fighter's bouts of every Pool and Swiss phase, to forfeit them",
  },
  'modules/programme/programme.service.ts': {
    lines: 1,
    why: 'the programme places the bouts of every Pool phase of each Tournament',
  },
  'modules/programme/estimated-parts.ts': {
    lines: 1,
    why: 'the "estimated" mark reads every phase of the Event once, each by its kind (S4)',
  },
  'modules/programme/suggest-stats.ts': {
    lines: 1,
    why: 'Suggest sizes a block for every pool round of each Tournament, drawn or estimated (S4)',
  },
  'modules/referees/assignment-board.service.ts': {
    lines: 1,
    why: 'the referee board lists the Pools of every Pool phase of the Event',
  },
  'modules/referees/staffing.service.ts': {
    lines: 1,
    why: 'the staffing count names each phase of the Event by its kind',
  },
  'modules/schedule/schedule-grid.service.ts': {
    lines: 1,
    why: 'the schedule board sorts every phase of the Event by kind',
  },
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !/\.(test|spec|fixtures)\.ts$/.test(path) ? [path] : [];
  });
}

/** The lines of `text` that read a Pool phase by its type. */
function poolTypeLines(text: string): string[] {
  const phases = READS_PHASES.test(text);
  return text
    .split('\n')
    .filter(
      (line) =>
        PATTERNS.slice(0, 2).some((p) => p.test(line)) || (phases && PATTERNS[2]!.test(line)),
    );
}

const found = new Map(
  sourceFiles(SRC)
    .map(
      (path) =>
        [
          relative(SRC, path).replaceAll('\\', '/'),
          poolTypeLines(readFileSync(path, 'utf8')),
        ] as const,
    )
    .filter(([path, lines]) => path !== OWNER && lines.length > 0),
);

describe('the Pool phases are read by poolPhasesOf only', () => {
  it('no other file reads "the" Pool phase', () => {
    const strays = [...found.keys()].filter((path) => !(path in LIST_READERS));
    expect(strays, 'read them with poolPhasesOf (modules/phases/pool-phases.ts)').toEqual([]);
  });

  it.each(Object.entries(LIST_READERS))('%s holds exactly its list reads', (path, { lines }) => {
    expect(found.get(path)?.length ?? 0).toBe(lines);
  });

  it('the owner itself holds the read', () => {
    expect(poolTypeLines(readFileSync(join(SRC, OWNER), 'utf8')).length).toBeGreaterThan(0);
  });
});
