import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { refusalSentence } from './round-actions';

/**
 * Every refusal the API's pool round code names (`apps/api/src/modules/phases/pool-rounds/`) is said
 * in the reader's words on the Pools page (hard rule 6). An unknown code falls back to the API's own
 * sentence, which is English: a French organiser read "Pool round 2 exists: delete it before…".
 */
const API = resolve(process.cwd(), '../api/src/modules/phases/pool-rounds');

const codesOfApi = (): string[] => {
  const codes = new Set<string>();
  for (const file of readdirSync(API).filter((f) => f.endsWith('.ts') && !f.includes('.test.'))) {
    for (const [, code] of readFileSync(join(API, file), 'utf8').matchAll(/code: '([a-z_]+)'/g)) {
      codes.add(code!);
    }
  }
  return [...codes].sort();
};

const said = (code: string) =>
  refusalSentence({ kind: 'http', status: 409, code } as never, (key) => key, 'the fallback');

describe('the refusals of a pool round, in the reader’s words', () => {
  it('reads the API’s codes (the list is not empty)', () => {
    expect(codesOfApi()).toContain('round_not_over');
  });

  it.each(codesOfApi())('%s has its own sentence', (code) => {
    expect(said(code)).toBe(`organizer.pools.rounds.refusal.${code}`);
  });
});
