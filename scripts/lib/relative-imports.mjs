/**
 * What one TypeScript source file imports, read from its text with no compiler
 * program behind it.
 *
 * `emit-program.mjs` follows these imports to learn what a build compiles, and
 * `check-test-code-leak.mjs` walks the same ones to learn who uses a module. The
 * two must resolve a specifier alike, so the resolver has one owner.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import ts from 'typescript';

export function isRelativeSpecifier(specifier) {
  return specifier.startsWith('./') || specifier.startsWith('../');
}

/**
 * Resolve a relative specifier the way Node/TS would for a .ts source tree.
 * `exists` is injected so this stays unit-testable without a filesystem.
 */
export function resolveRelativeImport(fromFile, specifier, exists) {
  const base = resolve(dirname(fromFile), specifier);
  const stripped = base.replace(/\.(js|mjs|cjs)$/, '');
  const candidates = [
    `${stripped}.ts`,
    `${stripped}.tsx`,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
    base,
  ];
  return candidates.find((candidate) => /\.tsx?$/.test(candidate) && exists(candidate)) ?? null;
}

/**
 * The imports of one file: `relative` holds the absolute paths of the source
 * files it names, `packages` the other specifiers as written. Type-only imports
 * count, because `tsc` compiles their target as well.
 */
export function readImports(file) {
  const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
  const relative = new Set();
  const packages = new Set();
  for (const { fileName: specifier } of importedFiles) {
    if (isRelativeSpecifier(specifier)) {
      const target = resolveRelativeImport(file, specifier, existsSync);
      if (target) relative.add(target);
    } else {
      packages.add(specifier);
    }
  }
  return { relative, packages };
}
