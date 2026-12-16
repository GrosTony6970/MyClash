/**
 * Complexity budget gate.
 *
 * Fails when a file over `fileLineLimit` lines, or a function over
 * `functionLineLimit` lines, appears outside
 * docs/code-quality-complexity-baseline.json. The baseline is a review ledger:
 * being in it means somebody looked and accepted it.
 *
 * ── Why this parses instead of counting braces ──────────────────────────────
 * This used to detect functions with a regex plus a running brace count over
 * raw text. That silently MISSED long functions, because it counted braces
 * inside strings, comments, template literals, regex literals and JSX. One `}`
 * in a string closes the frame early, the measured length collapses under the
 * limit, and the function vanishes from the report entirely — a false negative,
 * which is the worst failure mode a gate can have.
 *
 * Measured on this repo at the time of the rewrite: 133 named long functions in
 * apps/ and packages/ were invisible to the old detector, including a 342-line
 * listPublicParticipants and a 314-line populateBracket.
 *
 * TypeScript is already a repo dependency and gives exact node spans, so the
 * detector now asks the parser. Costs ~1.3s more on a full scan; irrelevant in
 * CI, and it is the difference between a gate that works and one that lies.
 *
 * ── The hard-to-read list (wizard ruling 72) ────────────────────────────────
 * The same walk scores each named function (scripts/lib/cognitive-complexity.mjs)
 * and lists those above 15 as warnings: worst 20 repo-wide, every one with
 * `--files a.ts b.ts` (which also checks the line limits of those files only).
 * The list never fails the build and has no baseline: it is a signal, not a
 * ledger.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';

import { cognitiveComplexity } from './lib/cognitive-complexity.mjs';
import { defineGate } from './lib/gate.mjs';
import { toRepoPath, walkRepoFiles } from './lib/repo-scan.mjs';

const root = process.cwd();
const baselinePath = join(root, 'docs', 'code-quality-complexity-baseline.json');

const fileLineLimit = 400;
const functionLineLimit = 50;
/** Above this score a function is listed as hard to read; the list never fails. */
const hardToReadAbove = 15;
/** The repo-wide list shows this many, worst first; `--files` shows all. */
const hardToReadCap = 20;
const scannedExtensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];

function countLines(source) {
  return source.split(/\r?\n/).length;
}

/**
 * The name to report a function under.
 *
 * Returns null for a genuinely anonymous function — an inline callback like
 * `.map(x => …)` or `useMemo(() => …)`. Those are deliberately NOT reported on
 * their own: their lines already count towards the named function they sit
 * inside, so flagging both would double-charge the same code and bury the
 * signal under hundreds of callbacks.
 */
function functionName(node) {
  if (node.name && ts.isIdentifier(node.name)) return node.name.text;
  if (ts.isConstructorDeclaration(node)) return 'constructor';

  const parent = node.parent;
  if (!parent) return null;
  // const foo = () => {}   /   const foo = function () {}
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  // { foo: () => {} }
  if (ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  // class C { foo = () => {} }
  if (ts.isPropertyDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  // export default function () {}
  if (ts.isExportAssignment(parent)) return 'default';

  return null;
}

/** Enclosing class name, so a method reads as `PhasesService.populateBracket`. */
function enclosingClass(node) {
  for (let cursor = node.parent; cursor; cursor = cursor.parent) {
    if (ts.isClassDeclaration(cursor) || ts.isClassExpression(cursor)) {
      return cursor.name && ts.isIdentifier(cursor.name) ? cursor.name.text : 'class';
    }
  }
  return null;
}

function isFunctionLike(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isGetAccessor(node) ||
    ts.isSetAccessor(node) ||
    ts.isConstructorDeclaration(node)
  );
}

/**
 * Long functions in one source file.
 *
 * Exported for scripts/check-complexity.test.mjs — a gate with no test of its
 * own is how the brace-counting bug survived as long as it did. The user-level
 * complexity hook imports it too: keep its name and shape.
 */
export function findFunctionHotspots(source, repoPath) {
  return analyseSource(source, repoPath).hotspots;
}

/**
 * Long functions AND hard-to-read ones (score above `hardToReadAbove`), from
 * one parse of the file.
 */
export function analyseSource(source, repoPath) {
  const sourceFile = parse(source, repoPath);
  const found = { hotspots: [], hardToRead: [] };
  const visit = (node) => {
    const name = isFunctionLike(node) ? functionName(node) : null;
    if (name) measure(node, name, sourceFile, repoPath, found);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  // Source order, so the report reads top-to-bottom per file.
  found.hotspots.sort((a, b) => a.sortKey - b.sortKey);
  return found;
}

function parse(source, repoPath) {
  const scriptKind = repoPath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : repoPath.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : undefined;
  return ts.createSourceFile(
    repoPath,
    source,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    scriptKind,
  );
}

/** One named function: its length against the limit, its score against the list. */
function measure(node, name, sourceFile, repoPath, found) {
  const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  const length = end - start + 1;
  const owner = enclosingClass(node);
  const label = owner ? `${owner}.${name}` : name;
  if (length > functionLineLimit) {
    found.hotspots.push({
      id: `${repoPath}:${start}`,
      sortKey: start,
      display: `${repoPath}:${start}: ${length} lines: ${label}`,
    });
  }
  const score = cognitiveComplexity(node);
  if (score > hardToReadAbove) {
    found.hardToRead.push({ score, display: `${repoPath}:${start}: score ${score}: ${label}` });
  }
}

/**
 * The report-only list (wizard ruling 72): warnings, so the run still exits 0.
 * Worst first; capped at `cap` lines plus one count line, or uncapped when
 * `cap` is null (`--files`, where a slice measures its own functions).
 */
export function hardToReadFindings(entries, cap) {
  const sorted = [...entries].sort((a, b) => b.score - a.score);
  const shown = cap === null ? sorted : sorted.slice(0, cap);
  const findings = shown.map((entry) => ({
    level: 'warn',
    message: `hard to read — ${entry.display}`,
  }));
  const hidden = sorted.length - shown.length;
  if (hidden > 0) {
    findings.push({ level: 'warn', message: `${hidden} more above ${hardToReadAbove}` });
  }
  return findings;
}

/**
 * Every hotspot in the repo, and how many files were read to find them.
 *
 * `scanned` is separate from the hotspot counts on purpose. The success line
 * used to report hotspots only, so a walk that reached nothing produced zero
 * hotspots and read as a clean repo — the one shape this gate cannot afford to
 * confuse, since a silent pass here lets every other budget through with it.
 */
export function scanRepo() {
  return scanFiles(walkRepoFiles(root, { extensions: scannedExtensions }));
}

/** The same scan over named files only (absolute paths). */
export function scanFiles(files) {
  const fileHotspots = [];
  const functionHotspots = [];
  const hardToRead = [];
  let scanned = 0;

  for (const file of files) {
    scanned += 1;
    const repoPath = toRepoPath(file);
    const source = readFileSync(file, 'utf8');
    const lines = countLines(source);
    if (lines > fileLineLimit) {
      fileHotspots.push({ id: repoPath, display: `${repoPath}: ${lines} lines` });
    }
    const found = analyseSource(source, repoPath);
    functionHotspots.push(...found.hotspots);
    hardToRead.push(...found.hardToRead);
  }

  return { fileHotspots, functionHotspots, hardToRead, scanned };
}

/** `--files a.ts b.ts`: the paths after the flag, resolved from the repo root. */
function namedFiles(argv) {
  const at = argv.indexOf('--files');
  if (at === -1) return null;
  return argv.slice(at + 1).map((path) => resolve(root, path));
}

/** The ledger a scan would write: ids only, sorted, both categories. */
export function baselineFrom({ fileHotspots, functionHotspots }) {
  return {
    files: fileHotspots.map((entry) => entry.id).sort(),
    functions: functionHotspots.map((entry) => entry.id).sort(),
  };
}

/**
 * Write the ledger.
 *
 * `target` is a parameter so a test can round-trip a baseline into a temp file.
 * Writing the real one is destructive in a way no test should be: the ledger is
 * line-keyed, several sessions re-point it, and rewriting it wholesale discards
 * entries somebody else is mid-way through earning.
 */
export function writeBaseline(next, target = baselinePath) {
  writeFileSync(target, `${JSON.stringify(next, null, 2)}\n`);
  return target;
}

/** Hotspots the ledger has not already accepted. */
export function unreviewed(hotspots, accepted) {
  return hotspots.filter((entry) => !accepted.includes(entry.id));
}

export const gate = defineGate({
  name: 'Complexity budget',
  entry: import.meta.url,
  run: ({ argv }) => {
    const files = namedFiles(argv);
    if (files && argv.includes('--write-baseline')) {
      // A ledger written from a few files would drop every other entry.
      throw new Error('--write-baseline scans the whole repo; it cannot take --files');
    }
    const { fileHotspots, functionHotspots, hardToRead, scanned } = files
      ? scanFiles(files)
      : scanRepo();

    if (argv.includes('--write-baseline')) {
      const next = baselineFrom({ fileHotspots, functionHotspots });
      writeBaseline(next);
      return {
        findings: [],
        scanned,
        summary: `Wrote complexity baseline with ${next.files.length} large files and ${next.functions.length} long functions.`,
      };
    }

    const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
    return {
      findings: [
        ...unreviewed(fileHotspots, baseline.files).map(
          (entry) => `new unreviewed large file — ${entry.display}`,
        ),
        ...unreviewed(functionHotspots, baseline.functions).map(
          (entry) => `new unreviewed long function — ${entry.display}`,
        ),
        ...hardToReadFindings(hardToRead, files ? null : hardToReadCap),
      ],
      scanned,
      summary: `Complexity baseline covers ${fileHotspots.length} large files and ${functionHotspots.length} long functions across ${scanned} scanned file(s).`,
      remedy:
        `Split it, or accept it: re-point ${baselinePath.split(/[\\/]/).slice(-2).join('/')} with\n` +
        '--write-baseline once HEAD is green and you have read the diff. The ledger is\n' +
        'line-keyed, so an edit above a baselined function re-points it on its own.',
    };
  },
});
