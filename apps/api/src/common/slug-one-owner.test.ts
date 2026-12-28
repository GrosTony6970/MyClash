import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { slugFromName } from '@myclash/types';
import { describe, expect, it } from 'vitest';

/**
 * The address of a Club, a Fighter or a ruleset is made by the one owner (`slugFromName`). Six private
 * makers dropped œ æ ø ł ß: "Cœur de Lion" was "c-ur-de-lion" when the API named it, "coeur-de-lion"
 * when a form did.
 */
describe('a slug made by the API', () => {
  it('spells out the letters an accent strip leaves', () => {
    expect(slugFromName('Cœur de Lion', 50)).toBe('coeur-de-lion');
    expect(slugFromName('Łukasz Strauß', 50)).toBe('lukasz-strauss');
  });

  it('has no private maker left', () => {
    const src = join(__dirname, '..');
    const makers = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !/\.test\.ts$/.test(file))
      .filter((file) =>
        readFileSync(join(src, file), 'utf8').includes("replace(/[^a-z0-9]+/g, '-')"),
      )
      .map((file) => relative(src, join(src, file)).replaceAll('\\', '/'));
    expect(makers).toEqual([]);
  });
});
