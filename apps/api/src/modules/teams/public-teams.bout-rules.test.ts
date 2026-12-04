import { afterEach, describe, expect, it, vi } from 'vitest';
import { isReportedFault, problemOf } from '../../common/api-exception.filter';
import { BOUTS, EVENT, TOURNAMENT, door, req } from './public-teams.fixtures';

/**
 * Every bout holds a copy of its rules (`bout-rules.ts`): one with none is a fault, refused loudly,
 * never read with its Tournament's rules of now. The team page decides from that copy how many
 * rounds each listed bout is fought over, so a listed bout with none takes the page down as a
 * fault: a 5xx the filter logs, never a page that guesses.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a team`s page: a listed bout with no copy of its rules', () => {
  it('is a fault (5xx, logged), even on a bout not fought yet', async () => {
    // G: Lyon's best-of-3 bout, not fought yet, so never priced.
    const bouts = BOUTS.map((row) => (row.id === 'bout-g' ? { ...row, match_rules: null } : row));
    const { controller } = door({ bouts });

    const fault = await controller.page(EVENT, TOURNAMENT, 'lyon', req()).catch((e: unknown) => e);

    expect(fault).toEqual(new Error('Bout bout-g holds no copy of its rules'));
    const problem = problemOf(fault);
    expect(problem.statusCode).toBe(500);
    expect(isReportedFault(problem)).toBe(true);
  });
});
