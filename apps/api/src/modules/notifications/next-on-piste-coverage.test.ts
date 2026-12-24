/**
 * Every write that puts a bout in play tells its piste that it moved on ("You are next",
 * `workers/next-on-piste.service.ts`).
 *
 * Such a write is easy to miss: of the clock's own, one passes its status in a variable, so a search for the
 * text `status: 'running'` finds two of the three. A missing call looks like nothing at all: the planned
 * alert still rings, and nobody is told that he is next.
 *
 * So the guard reads the code as a tree, not as text. In `clock.service.ts`, each method that updates
 * `matches` must reach the step, but the one that completes a bout: that is the completion owner's
 * (`di-wiring.regression.test.ts` holds its callers). And no other file may write `running` as a literal. One
 * writes it from a variable: `restoreMatchState` (`fighter-bouts.ts`), as a forfeit is taken back, and the
 * clock then pauses that bout.
 *
 * What it cannot prove is that the call sits on the right branch: `matches/clock-next-on-piste.test.ts` drives
 * each press.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';

const API_SRC = join(__dirname, '..', '..');
const CLOCK = join(API_SRC, 'modules', 'matches', 'clock.service.ts');

const parse = (file: string) =>
  ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

function each(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => each(child, visit));
}

/** `x.name(first, …)`: its first argument, else undefined. */
const callOf = (node: ts.Node, name: string): ts.Expression | undefined =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === name
    ? node.arguments[0]
    : undefined;

/** The payloads this node writes to `matches`. */
function updatesOfMatches(node: ts.Node): ts.Expression[] {
  const payloads: ts.Expression[] = [];
  each(node, (at) => {
    const payload = callOf(at, 'update');
    if (payload && /\.from\(\s*'matches'\s*\)/u.test(at.getText())) payloads.push(payload);
  });
  // A chain holds its inner calls: the same payload is found once per outer call.
  return [...new Set(payloads)];
}

/** Does the literal write this status? */
const writesStatus = (payload: ts.Expression, status: string): boolean =>
  ts.isObjectLiteralExpression(payload) &&
  payload.properties.some(
    (property) =>
      ts.isPropertyAssignment(property) &&
      property.name.getText() === 'status' &&
      property.initializer.getText() === `'${status}'`,
  );

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return entry.endsWith('.ts') && !/\.(test|fixtures|harness)\.ts$/u.test(entry) ? [full] : [];
  });
}

describe('a bout put in play moves its piste on', () => {
  const writers = new Map<string, { completes: boolean; tells: boolean }>();
  let elsewhere: string[] = [];
  beforeAll(() => {
    each(parse(CLOCK), (node) => {
      if (!ts.isMethodDeclaration(node)) return;
      const payloads = updatesOfMatches(node);
      if (payloads.length === 0) return;
      writers.set(node.name.getText(), {
        completes: payloads.every((payload) => writesStatus(payload, 'completed')),
        tells: /\.(tellWhoIsNext|movedOn)\(/u.test(node.getText()),
      });
    });
    elsewhere = sourceFiles(API_SRC)
      .filter((file) => file !== CLOCK && /'running'/u.test(readFileSync(file, 'utf8')))
      .filter((file) =>
        updatesOfMatches(parse(file)).some((payload) => writesStatus(payload, 'running')),
      );
  }, 60_000);

  it('finds the writers of a bout in the clock', () => {
    expect([...writers.keys()].sort()).toEqual([
      'completeOnEnd',
      'startOnCopy',
      'writeBout',
      'writeIfNotCompleted',
    ]);
    expect(writers.get('completeOnEnd')?.completes).toBe(true);
  });

  it('each of them tells, but the one that completes the bout', () => {
    const silent = [...writers].filter(([, { completes, tells }]) => !completes && !tells);
    expect(silent.map(([name]) => name)).toEqual([]);
  });

  it('no other file writes a bout as running, in so many words', () => {
    expect(elsewhere.map((file) => file.slice(API_SRC.length))).toEqual([]);
  });
});

/**
 * The clock and the completion owner take the step as an optional dependency. Imported as a type, or not
 * provided, Nest injects `undefined` and says nothing: the pad works, and nobody is told that he is next.
 */
describe('the step reaches who calls it', () => {
  const read = (rel: string) => readFileSync(join(API_SRC, rel), 'utf8');

  it.each(['modules/matches/clock.service.ts', 'modules/phases/match-completion.service.ts'])(
    '%s imports it as a value',
    (file) => {
      expect(read(file)).toMatch(/^import \{ NextOnPisteService \} from/mu);
      expect(read(file)).toMatch(
        /@Optional\(\) private readonly nextOnPiste\?: NextOnPisteService,/u,
      );
    },
  );

  it('the notification leaf provides and exports it, and both modules import the leaf', () => {
    const leaf = read('modules/notifications/notification-scheduling.module.ts');
    expect(leaf).toMatch(/providers: \[[^\]]*\bNextOnPisteService,/u);
    expect(leaf).toMatch(/exports: \[[^\]]*\bNextOnPisteService,/u);
    expect(read('modules/phases/phases.module.ts')).toMatch(
      /imports: \[[^\]]*\bNotificationSchedulingModule,/u,
    );
    // The clock's module reaches it through WorkersModule, which exports the leaf again.
    expect(read('modules/matches/matches.module.ts')).toMatch(/imports: \[[^\]]*\bWorkersModule,/u);
    expect(read('workers/workers.module.ts')).toMatch(
      /exports: \[[^\]]*\bNotificationSchedulingModule\b/u,
    );
  });
});
