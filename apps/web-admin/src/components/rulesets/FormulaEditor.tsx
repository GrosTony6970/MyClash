'use client';

import { useMemo, useState } from 'react';
import { FORMULA_VARIABLE_KEYS, renderFormula } from '@myclash/rulesets';
import type { BinaryOperator, FormulaNode, VariableKey } from '@myclash/rulesets';
import { useI18n } from '@myclash/next-i18n/client';

type Token =
  | { kind: 'var'; name: VariableKey }
  | { kind: 'op'; op: BinaryOperator }
  | { kind: 'literal'; value: number }
  | { kind: 'lparen' }
  | { kind: 'rparen' };

interface Props {
  value: FormulaNode | null;
  onChange: (next: FormulaNode | null, validationError: string | null) => void;
  disabled?: boolean;
  /**
   * The variables offered in the palette. Defaults to the full set, so every
   * existing mount is unchanged. The double-penalty editor passes a single
   * variable (`doubleHits`, TF_v1's `n`) so it cannot reference stats that are
   * meaningless in a penalty term — the parser and AST are variable-agnostic,
   * only the palette narrows.
   */
  variables?: readonly VariableKey[];
}

const OPERATORS: BinaryOperator[] = ['+', '-', '*', '/', 'max'];

/** An operator as the author reads it: `max` between two terms says "at least". */
const operatorLabel = (t: ReturnType<typeof useI18n>['t'], op: BinaryOperator): string =>
  op === 'max' ? t('admin.rulesets.atLeast') : op;

function variableLabel(t: ReturnType<typeof useI18n>['t'], v: VariableKey): string {
  return t(`admin.rulesets.variables.${v}`);
}

function variableMeaning(t: ReturnType<typeof useI18n>['t'], v: VariableKey): string {
  return t(`admin.rulesets.variableMeaning.${v}`);
}

function tokenLabel(t: ReturnType<typeof useI18n>['t'], token: Token): string {
  switch (token.kind) {
    case 'var':
      return variableLabel(t, token.name);
    case 'op':
      return operatorLabel(t, token.op);
    case 'literal':
      return String(token.value);
    case 'lparen':
      return '(';
    case 'rparen':
      return ')';
  }
}

export function FormulaEditor({
  value,
  onChange,
  disabled,
  variables = FORMULA_VARIABLE_KEYS,
}: Props) {
  const { t } = useI18n();
  const [tokens, setTokens] = useState<Token[]>(() => astToTokens(value));
  const [literalDraft, setLiteralDraft] = useState('');

  const { ast, error } = useMemo(() => parseTokens(tokens), [tokens]);

  function commit(next: Token[]) {
    setTokens(next);
    const { ast: parsed, error: err } = parseTokens(next);
    onChange(parsed, err ? t(FORMULA_ERROR_KEY[err]) : null);
  }

  function appendVar(v: VariableKey) {
    if (disabled) return;
    commit([...tokens, { kind: 'var', name: v }]);
  }
  function appendOp(op: BinaryOperator) {
    if (disabled) return;
    commit([...tokens, { kind: 'op', op }]);
  }
  function appendLiteral() {
    if (disabled) return;
    const n = Number(literalDraft);
    if (!Number.isFinite(n)) return;
    commit([...tokens, { kind: 'literal', value: n }]);
    setLiteralDraft('');
  }
  function appendParen(kind: 'lparen' | 'rparen') {
    if (disabled) return;
    commit([...tokens, { kind } as Token]);
  }
  function removeAt(idx: number) {
    if (disabled) return;
    commit(tokens.filter((_, i) => i !== idx));
  }
  function clear() {
    if (disabled) return;
    commit([]);
  }

  return (
    <div className="rounded-md border border-border bg-surface p-4">
      <div className="mb-3 flex min-h-[42px] flex-wrap items-center gap-2 rounded-md border border-border bg-background p-2">
        {/* Round 8: "Score =" prefix frames the token row as an explicit
            equation so operators don't miss that they're building the
            score formula. */}
        <span className="select-none font-mono text-sm font-semibold text-foreground-secondary">
          {t('admin.rulesets.scoreEquals')}
        </span>
        {tokens.length === 0 ? (
          <p className="text-sm italic text-muted">{t('admin.rulesets.formulaEmpty')}</p>
        ) : (
          tokens.map((token, idx) => (
            <button
              key={`${idx}-${tokenLabel(t, token)}`}
              type="button"
              onClick={() => removeAt(idx)}
              disabled={disabled}
              className={`rounded-md px-2 py-1 text-sm font-mono ${
                token.kind === 'op'
                  ? 'bg-red-100 text-red-700'
                  : token.kind === 'literal'
                    ? 'bg-amber-100 text-amber-800'
                    : token.kind === 'var'
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-slate-200 text-slate-700'
              } hover:opacity-70 disabled:opacity-50`}
              title={t('admin.rulesets.removeToken')}
            >
              {tokenLabel(t, token)}
            </button>
          ))
        )}
      </div>

      <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
        {t('admin.rulesets.variablesTitle')}
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        {variables.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => appendVar(v)}
            disabled={disabled}
            className="rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
          >
            + {variableLabel(t, v)}
          </button>
        ))}
      </div>

      <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
        {t('admin.rulesets.operatorsTitle')}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {OPERATORS.map((op) => (
          <button
            key={op}
            type="button"
            onClick={() => appendOp(op)}
            disabled={disabled}
            className="h-8 min-w-8 rounded-md border border-red-200 bg-red-50 px-2 font-mono text-sm font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
          >
            {operatorLabel(t, op)}
          </button>
        ))}
        <button
          type="button"
          onClick={() => appendParen('lparen')}
          disabled={disabled}
          className="h-8 rounded-md border border-border bg-background px-2 font-mono text-sm font-bold text-foreground-secondary hover:bg-surface disabled:opacity-50"
        >
          (
        </button>
        <button
          type="button"
          onClick={() => appendParen('rparen')}
          disabled={disabled}
          className="h-8 rounded-md border border-border bg-background px-2 font-mono text-sm font-bold text-foreground-secondary hover:bg-surface disabled:opacity-50"
        >
          )
        </button>
        <input
          aria-label={t('admin.rulesets.numberPlaceholder')}
          type="number"
          value={literalDraft}
          onChange={(e) => setLiteralDraft(e.target.value)}
          placeholder={t('admin.rulesets.numberPlaceholder')}
          disabled={disabled}
          className="h-8 w-24 rounded-md border border-amber-200 bg-amber-50 px-2 text-xs"
        />
        <button
          type="button"
          onClick={appendLiteral}
          disabled={disabled || !literalDraft}
          className="h-8 rounded-md border border-amber-200 bg-amber-50 px-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
        >
          + {t('admin.rulesets.addNumber')}
        </button>
        <button
          type="button"
          onClick={clear}
          disabled={disabled || tokens.length === 0}
          className="ml-auto rounded-md border border-border px-2 py-1 text-xs font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50"
        >
          {t('admin.rulesets.clearFormula')}
        </button>
      </div>

      <div className="mt-3 rounded-md border border-border bg-background p-2 text-sm">
        <span className="mr-2 text-xs font-semibold uppercase tracking-wider text-muted">
          {t('admin.rulesets.preview')}
        </span>
        {ast ? (
          <code className="font-mono text-foreground">
            {renderFormula(ast, { label: (key) => variableLabel(t, key) })}
          </code>
        ) : (
          // No formula means a reason: the parser always gives one.
          <span className="italic text-danger">{t(FORMULA_ERROR_KEY[error!])}</span>
        )}
      </div>

      <VariableMeanings variables={variables} />
    </div>
  );
}

/** One plain sentence per variable the palette offers (ruling 2026-11-27). */
function VariableMeanings({ variables }: { variables: readonly VariableKey[] }) {
  const { t } = useI18n();
  return (
    <div className="mt-3">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
        {t('admin.rulesets.variableMeaningsTitle')}
      </h4>
      <dl className="space-y-1 text-xs">
        {variables.map((v) => (
          <div key={v}>
            <dt className="inline font-semibold text-foreground">{variableLabel(t, v)}: </dt>
            <dd className="inline text-foreground-secondary">{variableMeaning(t, v)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// ── AST <-> tokens ───────────────────────────────────────────────────────

function astToTokens(ast: FormulaNode | null): Token[] {
  if (!ast) return [];
  const out: Token[] = [];
  function walk(node: FormulaNode, needsMoreThan = -1) {
    if (node.type === 'literal') {
      out.push({ kind: 'literal', value: node.value });
      return;
    }
    if (node.type === 'var') {
      out.push({ kind: 'var', name: node.name });
      return;
    }
    const needsParens = precedence(node.op) <= needsMoreThan;
    if (needsParens) out.push({ kind: 'lparen' });
    walk(node.left, precedence(node.op) - 1);
    out.push({ kind: 'op', op: node.op });
    // The parser reads left to right: without brackets, `a - (b - c)` came back as `a - b - c`.
    walk(node.right, precedence(node.op));
    if (needsParens) out.push({ kind: 'rparen' });
  }
  walk(ast);
  return out;
}

// ── Shunting-yard parser ─────────────────────────────────────────────────

/** `max` binds the loosest: "hits received + penalty at least 1" is the sum, at least 1. */
function precedence(op: BinaryOperator): number {
  if (op === 'max') return 0;
  return op === '+' || op === '-' ? 1 : 2;
}

/** Why a formula does not parse; the editor words it in the reader's language. */
type FormulaError = 'empty' | 'invalid' | 'parens';

const FORMULA_ERROR_KEY: Record<FormulaError, string> = {
  empty: 'admin.rulesets.formulaError.empty',
  invalid: 'admin.rulesets.formulaError.invalid',
  parens: 'admin.rulesets.formulaError.parens',
};

function parseTokens(tokens: Token[]): { ast: FormulaNode | null; error: FormulaError | null } {
  if (tokens.length === 0) return { ast: null, error: 'empty' };

  const output: FormulaNode[] = [];
  const ops: Array<{ kind: 'op'; op: BinaryOperator } | { kind: 'lparen' }> = [];

  function applyOp() {
    const opEntry = ops.pop();
    if (!opEntry || opEntry.kind !== 'op') return false;
    const right = output.pop();
    const left = output.pop();
    if (!right || !left) return false;
    output.push({ type: 'binop', op: opEntry.op, left, right });
    return true;
  }

  for (const token of tokens) {
    if (token.kind === 'literal') {
      output.push({ type: 'literal', value: token.value });
    } else if (token.kind === 'var') {
      output.push({ type: 'var', name: token.name });
    } else if (token.kind === 'op') {
      while (
        ops.length > 0 &&
        ops[ops.length - 1]!.kind === 'op' &&
        precedence((ops[ops.length - 1] as { op: BinaryOperator }).op) >= precedence(token.op)
      ) {
        if (!applyOp()) return { ast: null, error: 'invalid' };
      }
      ops.push(token);
    } else if (token.kind === 'lparen') {
      ops.push({ kind: 'lparen' });
    } else if (token.kind === 'rparen') {
      while (ops.length > 0 && ops[ops.length - 1]!.kind === 'op') {
        if (!applyOp()) return { ast: null, error: 'invalid' };
      }
      const top = ops.pop();
      if (!top || top.kind !== 'lparen') return { ast: null, error: 'parens' };
    }
  }

  while (ops.length > 0) {
    const top = ops[ops.length - 1]!;
    if (top.kind === 'lparen') return { ast: null, error: 'parens' };
    if (!applyOp()) return { ast: null, error: 'invalid' };
  }

  if (output.length !== 1) return { ast: null, error: 'invalid' };
  return { ast: output[0]!, error: null };
}
