import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';

import { cognitiveComplexity } from './cognitive-complexity.mjs';

/** The score of the first named function in `source`. */
function scoreOf(source) {
  const sf = ts.createSourceFile('a.ts', source, ts.ScriptTarget.Latest, true);
  let found = null;
  const visit = (node) => {
    if (!found && ts.isFunctionDeclaration(node)) found = node;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return cognitiveComplexity(found);
}

test('a flat function scores 0', () => {
  assert.equal(scoreOf('function f() { const a = 1; return a + 2; }'), 0);
});

test('an if inside an if scores 1 + (1 + 1 nesting) = 3', () => {
  assert.equal(scoreOf('function f(a, b) { if (a) { if (b) {} } }'), 3);
});

test('each run of the same && / || operator scores 1', () => {
  assert.equal(scoreOf('function f(a, b, c, d) { return a && b && c || d; }'), 2);
});

test('else if and else score 1 each, with no nesting increment', () => {
  // if 1, else if 1, else 1
  assert.equal(scoreOf('function f(a, b) { if (a) {} else if (b) {} else {} }'), 3);
});

test('loops, catch, switch and ?: score 1 plus their nesting', () => {
  // for 1; while inside it 1+1; catch 1; switch 1; ?: 1
  const source = [
    'function f(xs, k) {',
    '  for (const x of xs) { while (x) {} }',
    '  try { g(); } catch (e) {}',
    '  switch (k) { case 1: break; }',
    '  return k ? 1 : 2;',
    '}',
  ].join('\n');
  assert.equal(scoreOf(source), 1 + 2 + 1 + 1 + 1);
});

test('a nested callback adds nesting, without scoring itself', () => {
  // the arrow raises nesting to 1, so its if scores 1 + 1
  assert.equal(scoreOf('function f(xs) { xs.map((x) => { if (x) {} }); }'), 2);
});
