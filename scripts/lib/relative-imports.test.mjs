import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import { isRelativeSpecifier, resolveRelativeImport } from './relative-imports.mjs';

test('separates relative specifiers from package names', () => {
  assert.equal(isRelativeSpecifier('./x'), true);
  assert.equal(isRelativeSpecifier('../x'), true);
  assert.equal(isRelativeSpecifier('@myclash/types'), false);
  assert.equal(isRelativeSpecifier('vitest'), false);
});

// resolveRelativeImport returns platform-native absolute paths (path.resolve
// prepends a drive letter on Windows), so expectations are built the same way
// rather than written as literals.
const abs = (...parts) => resolve('/w/src', ...parts);

test('resolves relative imports through extension and index probing', () => {
  const files = new Set([abs('a.ts'), abs('b.tsx'), abs('dir/index.ts')]);
  const exists = (p) => files.has(p);
  const at = (specifier) => resolveRelativeImport(abs('entry.ts'), specifier, exists);
  assert.equal(at('./a'), abs('a.ts'));
  assert.equal(at('./b'), abs('b.tsx'));
  assert.equal(at('./dir'), abs('dir/index.ts'));
  assert.equal(at('./missing'), null);
});

test('resolves a .js specifier to its .ts source (node16 ESM style)', () => {
  const files = new Set([abs('a.ts')]);
  assert.equal(
    resolveRelativeImport(abs('entry.ts'), './a.js', (p) => files.has(p)),
    abs('a.ts'),
  );
});
