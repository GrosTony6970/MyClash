/**
 * myclash/no-dropped-db-error
 *
 * A database call never throws: it answers `{ data, error }`. A call that takes `data` alone reads a
 * failure as "there is none". The review of 2026-12-25 found 135 of them in the API, and what they did:
 * a person who had switched a notice off was told all the same, an Event's referee rules went back to
 * the defaults, a taken address was "available".
 *
 * So every answer is asked for its `error`, and a write whose answer nobody looks at is refused too. The
 * usual line after it is `if (error) throw databaseFailed('the read of matches', error)`. A caller that
 * may go on without the rows says so in code: `reportDatabaseFault`, or a log line in our own words.
 *
 * There is no baseline: the count was brought to zero with the rule. `// db-error-exempt: <reason>` on the
 * line above is the one way out.
 *
 * It reads the shapes the API uses, one by one or in a `Promise.all`: a destructured answer, an answer
 * kept whole (`const res = await …`) of which only `res.data` or `res.count` is read, and an `await`
 * that stands alone. An answer handed on whole is its reader's to check.
 */
const VERBS = new Set(['select', 'insert', 'update', 'upsert', 'delete']);

/** The database call at the root of `a.from('t').select().eq()`, or null. */
function isDatabaseCall(node) {
  let verb = false;
  let current = node;
  while (current && current.type === 'CallExpression') {
    const callee = current.callee;
    if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return false;
    const name = callee.property.name;
    if (name === 'rpc') return true;
    // `Array.from`, `Buffer.from` and a storage bucket have no database verb after them.
    if (name === 'from') return verb;
    if (VERBS.has(name)) verb = true;
    current = callee.object;
  }
  return false;
}

/** `{ data }` with no `error` and no rest that would hold it. */
function dropsError(pattern) {
  if (pattern?.type !== 'ObjectPattern') return false;
  const keys = pattern.properties.map((p) => (p.type === 'Property' ? p.key.name : '...'));
  return (
    (keys.includes('data') || keys.includes('count')) &&
    !keys.includes('error') &&
    !keys.includes('...')
  );
}

/** `const res = await …`, then `res.data` or `res.count` alone. Handed on whole, it is not followed. */
function neverAsked(identifier, declared) {
  const variable = declared.find((v) => v.name === identifier.name);
  const reads = (variable?.references ?? []).filter((ref) => ref.isRead());
  return (
    reads.length > 0 &&
    reads.every(({ identifier: { parent } }) => {
      if (parent.type === 'VariableDeclarator') return dropsError(parent.id);
      return parent.type === 'MemberExpression' && ['data', 'count'].includes(parent.property.name);
    })
  );
}

export default {
  meta: {
    type: 'problem',
    docs: { description: 'disallow a database call whose `error` nobody reads' },
    messages: {
      dropped:
        "This database call fails in silence: its `error` is not read, so a failure looks like 'there is none'. Take `error` too, and throw `databaseFailed('the read of <table>', error)`, or `reportDatabaseFault` where the work must go on. `// db-error-exempt: <reason>` above it is the one way out.",
    },
    schema: [],
  },
  create(context) {
    const sourceCode = context.sourceCode;
    const exempt = (node) =>
      sourceCode
        .getAllComments()
        .some(
          (comment) =>
            /db-error-exempt: \S/u.test(comment.value) &&
            comment.loc.end.line >= node.loc.start.line - 1 &&
            comment.loc.end.line <= node.loc.start.line,
        );
    const report = (node) => {
      if (!exempt(node)) context.report({ node, messageId: 'dropped' });
    };

    return {
      VariableDeclarator(node) {
        if (node.init?.type !== 'AwaitExpression') return;
        const awaited = node.init.argument;
        const declared = sourceCode.getDeclaredVariables(node);
        const drops = (target) =>
          target?.type === 'Identifier' ? neverAsked(target, declared) : dropsError(target);
        if (isDatabaseCall(awaited)) return drops(node.id) ? report(node) : undefined;
        const all = awaited.type === 'CallExpression' && awaited.arguments[0];
        if (node.id.type !== 'ArrayPattern' || all?.type !== 'ArrayExpression') return;
        node.id.elements.forEach((element, i) => {
          if (isDatabaseCall(all.elements[i]) && drops(element)) report(element);
        });
      },
      ExpressionStatement(node) {
        const { expression } = node;
        if (expression.type === 'AwaitExpression' && isDatabaseCall(expression.argument))
          report(node);
      },
    };
  },
};
