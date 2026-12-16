/**
 * How hard a function is to read: a simplified cognitive complexity score
 * (SonarSource's rules), for the complexity gate's report-only list (wizard
 * ruling 72).
 *
 *   +1 for each `if`, `else if`, `else`, loop, `catch`, `switch` and `?:`;
 *   +1 for each run of the same `&&` / `||` operator (`a && b && c || d` = 2);
 *   + the nesting level for an `if`, loop, `catch`, `switch` or `?:` that sits
 *     inside another one. A nested function scores nothing itself but nests
 *     what is inside it.
 *
 * Simplified: no score for labelled jumps or recursion. The list never fails
 * the build, so a near-enough score is enough.
 */
import ts from 'typescript';

const LOGICAL = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken]);

function isLoop(node) {
  return (
    ts.isForStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  );
}

function isNestedFunction(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node)
  );
}

/** A `&&` / `||` that starts a new run: its parent is not the same operator. */
function startsLogicalRun(node) {
  if (!ts.isBinaryExpression(node) || !LOGICAL.has(node.operatorToken.kind)) return false;
  const parent = node.parent;
  return !(ts.isBinaryExpression(parent) && parent.operatorToken.kind === node.operatorToken.kind);
}

/** An `if` and its `else if` / `else` chain. */
function scoreIf(node, nesting, walk) {
  let score = 1 + nesting;
  score += walk(node.expression, nesting);
  score += walk(node.thenStatement, nesting + 1);
  let rest = node.elseStatement;
  while (rest && ts.isIfStatement(rest)) {
    score += 1 + walk(rest.expression, nesting) + walk(rest.thenStatement, nesting + 1);
    rest = rest.elseStatement;
  }
  if (rest) score += 1 + walk(rest, nesting + 1);
  return score;
}

function walkChildren(node, nesting, walk) {
  let score = 0;
  ts.forEachChild(node, (child) => {
    score += walk(child, nesting);
  });
  return score;
}

/** The score of `node` and everything under it, at `nesting`. */
function walk(node, nesting) {
  if (ts.isIfStatement(node)) return scoreIf(node, nesting, walk);
  if (isLoop(node) || ts.isCatchClause(node) || ts.isSwitchStatement(node)) {
    return 1 + nesting + walkChildren(node, nesting + 1, walk);
  }
  if (ts.isConditionalExpression(node)) {
    return 1 + nesting + walkChildren(node, nesting + 1, walk);
  }
  if (isNestedFunction(node)) return walkChildren(node, nesting + 1, walk);
  const own = startsLogicalRun(node) ? 1 : 0;
  return own + walkChildren(node, nesting, walk);
}

/** The score of one function: its body, at nesting 0. */
export function cognitiveComplexity(node) {
  return node.body ? walk(node.body, 0) : 0;
}
