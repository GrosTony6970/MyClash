/// <reference types="node" />
// The package declares no Node types (it has no dependency at all, and its build excludes tests):
// this test alone reads a file, with the root's `@types/node`.
/**
 * The imports go one way: `match-format.ts` asks `survivor.ts`, never the other way (slice 3
 * plan, S1 "Imports one way"). The package builds as CommonJS and nothing else gates a cycle: a
 * value import from `./match-format` here would make the two files require each other, and one of
 * them would read the other half-built. So would a value from `./index` (the barrel requires
 * `match-format`), a re-export, or a value from any file that requires `match-format`. So every
 * import and re-export of the file is type-only: a type is erased from the output, so it may stay.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(join(__dirname, 'survivor.ts'), 'utf8');

/** Every statement of the file that names another module, whole, across lines. */
const imports = source.match(/^import\s[\s\S]*?['"][^'"]+['"];/gm) ?? [];
const reExports = source.match(/^export\s[^;]*?\sfrom\s+['"][^'"]+['"];/gm) ?? [];

describe('survivor.ts', () => {
  it('has imports to read', () => {
    expect(imports.length).toBeGreaterThan(0);
  });

  it('imports only types', () => {
    for (const line of imports) expect(line).toMatch(/^import type\s/);
  });

  it('re-exports only types', () => {
    for (const line of reExports) expect(line).toMatch(/^export type\s/);
  });

  it('requires nothing', () => {
    expect(source).not.toMatch(/\brequire\s*\(|\bimport\s*\(/);
  });
});
