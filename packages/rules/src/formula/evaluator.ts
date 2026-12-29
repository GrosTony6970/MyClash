/**
 * packages/rulesets/src/formula/evaluator.ts
 *
 * Pure recursive evaluator for the FormulaRuleset AST.
 *
 * Division by zero divides by 1: `x / 0 = x`. So a club formula that divides
 * by the hits received ranks an unbeaten fighter first rather than last, and no
 * division gives NaN or Infinity. A constant can still be big enough to overflow:
 * publishing a ruleset tries it on sample Fighters first. TF_v1 never divides by less
 * than 1 (`computeScore` in `../tf_v1/score.ts`), which a formula writes with
 * `max`. Missing variables resolve to 0.
 */
import type { FormulaNode, VariableKey } from './types';

export type FormulaScope = Record<VariableKey, number>;

export function evaluateFormula(node: FormulaNode, scope: FormulaScope): number {
  if (node.type === 'literal') return node.value;
  if (node.type === 'var') return scope[node.name] ?? 0;

  const left = evaluateFormula(node.left, scope);
  const right = evaluateFormula(node.right, scope);
  switch (node.op) {
    case '+':
      return left + right;
    case '-':
      return left - right;
    case '*':
      return left * right;
    case '/':
      return right === 0 ? left : left / right;
    case 'max':
      return Math.max(left, right);
  }
}
