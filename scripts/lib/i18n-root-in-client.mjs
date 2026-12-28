/**
 * Which browser modules of a Next app load the `@myclash/i18n` ROOT.
 *
 * The root composes every namespace in both locales (`packages/i18n/src/index.ts`), so one value
 * import of it in a module that ships to the browser puts the whole dictionary, EN and FR, in a
 * chunk. `app/global-error.tsx` did that in all three apps. Next names the global error page's
 * chunks in every page's HTML, so every page of web-public loaded ~188 KB gzip and every page of
 * the pad ~235 KB gzip of words it never read, and the bundle budget did not weigh that chunk.
 * A browser module takes its translator from `@myclash/i18n/runtime` and its words from its
 * app's surface (`/public`, `/staff`). web-admin has no surface: a page loads its own groups of
 * words, in one language (`/words/*`, ruling 1085). One value import of a surface, or of a
 * namespace (`/messages/*`), would put back what that took away, so the scan refuses them there.
 * It refuses a word file taken by a fixed name too: `/words/fr/organizer.swiss` gives an English
 * reader French words. `src/i18n/load-words.ts` names them by a template that starts at the
 * language; `/words/error-page` is English on purpose. The pad has the same rule: a page loads the
 * file of one language (`apps/web-staff/src/i18n/pad-words.ts`), and the surface `/staff` is for the
 * server. That one module names it, in an `import()` the browser never reaches; `serverWords` is it.
 *
 * "Browser module" is not a directive. Three web-public modules with no `'use client'` read the
 * root too: each renders on the server, and a client page also imports it, so it ships. So the
 * scan starts at every `'use client'` module, and at `instrumentation-client.ts` (Next ships it
 * to the browser with no directive), and follows its imports (relative, `@/` = `src/`, dynamic
 * `import()`), and every module it reaches is a browser module. A server-only module may import
 * the root: it never ships. Type-only imports and re-exports are erased and pass.
 *
 * Workspace packages (`@myclash/*`) are not walked: the scan stops at the app's own source. A
 * package module that imports the root still ships its bytes, and the bundle budget
 * (`scripts/check-bundle-budgets.mjs`) weighs them only when they land on every page (the shell,
 * the root layout, the global error page). One route's client page that reaches such a module
 * ships the dictionary in that route's chunk, and no budget weighs it.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import ts from 'typescript';

import { toRepoPath, walkRepoFiles } from './repo-scan.mjs';

const ROOT = '@myclash/i18n';
const PIECES = ['/public', '/staff', '/messages/', '/words/'].map((path) => ROOT + path);
/** What an app that loads its words per page may take: the head of its template, and two small files. */
const WORDS_PER_PAGE = ['', 'error-page', 'clear-last-reason'].map(
  (file) => `${ROOT}/words/${file}`,
);
// A block comment is matched unrolled (`[^*]*\*+(?:[^*/][^*]*\*+)*\/`): its body cannot hold a
// `*/`, so a header splits into comments one way only. The lazy `[\s\S]*?\*\/` could run across
// a `*/` into the next comment, and `'/*' + '*//*'.repeat(n)` then took 2^n tries (CodeQL js/redos).
const USE_CLIENT = /^(?:\s|\/\/[^\n]*\n|\/\*[^*]*\*+(?:[^*/][^*]*\*+)*\/)*['"]use client['"]/;
const SUFFIXES = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];
const BROWSER_ENTRY = 'instrumentation-client.ts';

/** `export type { … } from` or `export { type A, type B } from`: erased, loads nothing. */
function isTypeOnlyExport(node) {
  if (node.isTypeOnly) return true;
  const clause = node.exportClause;
  return (
    clause !== undefined &&
    ts.isNamedExports(clause) &&
    clause.elements.length > 0 &&
    clause.elements.every((element) => element.isTypeOnly)
  );
}

function isTypeOnly(clause) {
  if (!clause) return false; // a bare `import 'x'` runs the module
  if (clause.isTypeOnly) return true;
  const bindings = clause.namedBindings;
  return (
    !clause.name &&
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((element) => element.isTypeOnly)
  );
}

/** The name an `import()` gives: whole, or up to its first `${` when it names a package. */
function dynamicSpecifier(argument) {
  if (argument === undefined) return null;
  if (ts.isStringLiteralLike(argument)) return argument.text;
  if (!ts.isTemplateExpression(argument)) return null;
  return argument.head.text.startsWith('@myclash/') ? argument.head.text : null;
}

/** The specifiers a module loads at run time: static imports, re-exports, and `import()` unless told. */
export function valueImportsOf(source, fileName = 'module.tsx', withDynamic = true) {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false);
  const specifiers = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && !isTypeOnly(node.importClause)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !isTypeOnlyExport(node)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      withDynamic &&
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const specifier = dynamicSpecifier(node.arguments[0]);
      if (specifier !== null) specifiers.push(specifier);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return specifiers;
}

export function resolveLocal(appRoot, from, specifier) {
  let base;
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    base = resolve(dirname(from), specifier);
  } else if (specifier.startsWith('@/')) {
    base = join(appRoot, 'src', specifier.slice(2));
  } else {
    return null; // a package: not this app's source
  }
  const stem = base.replace(/\.js$/, '');
  for (const suffix of SUFFIXES) {
    const candidate = stem + suffix;
    if (/\.tsx?$/.test(candidate) && existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null; // CSS, JSON, an asset
}

/** The root, and, in an app that loads its words per page, every other whole piece of it. */
function bringsWords(specifier, wordsPerPage) {
  if (specifier === ROOT) return true;
  if (!wordsPerPage || WORDS_PER_PAGE.includes(specifier)) return false;
  return PIECES.some((piece) => specifier.startsWith(piece));
}

/**
 * The app's browser modules (`reached`), and those among them that import the root, or with
 * `wordsPerPage` any whole piece of the dictionary (`findings`), as repo paths. `serverWords` is the
 * one module, from the app's root, whose `import()` runs on the server alone: its static imports are
 * judged as any other's.
 *
 * `reached` is returned so a test can prove the walk found something: a scan that reaches no
 * module finds no root import and passes, and that must never read as a clean bill.
 */
export function i18nRootInClient(appRoot, { wordsPerPage = false, serverWords } = {}) {
  const sources = walkRepoFiles(appRoot, { extensions: ['.ts', '.tsx'] }).filter(
    (file) => !/\.(test|spec)\.tsx?$/.test(file) && !file.endsWith('.d.ts'),
  );
  const entry = join(appRoot, BROWSER_ENTRY);
  const queue = sources.filter(
    (file) => file === entry || USE_CLIENT.test(readFileSync(file, 'utf8')),
  );
  const reached = new Set(queue);
  const findings = [];
  while (queue.length > 0) {
    const file = queue.shift();
    const withDynamic = !serverWords || file !== join(appRoot, serverWords);
    for (const specifier of valueImportsOf(readFileSync(file, 'utf8'), file, withDynamic)) {
      if (bringsWords(specifier, wordsPerPage)) {
        findings.push(toRepoPath(file));
        continue;
      }
      const next = resolveLocal(appRoot, file, specifier);
      if (next && !reached.has(next)) {
        reached.add(next);
        queue.push(next);
      }
    }
  }
  return { reached: [...reached].map((file) => toRepoPath(file)), findings };
}
