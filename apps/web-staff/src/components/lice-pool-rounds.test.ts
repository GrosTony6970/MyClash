/**
 * The pad's Pool list of a Tournament of two pool rounds (S2 part 2, Task 20). Piste 1 runs Pool 1
 * of round 1 and Pool 3 of round 2; Pool 2 (round 1) and Pool 4 (round 2) run elsewhere. The
 * piste's own Pools come first, as before, then the others; each part lists its rounds in order,
 * under a title from two rounds on. A side of a prepared bout reads "To be decided".
 *
 * web-staff has no React test setup: the list is drawn once on the server renderer.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PoolMatchList } from '../../app/lices/[liceId]/_components/PoolMatchList';
import { PoolCardHeader } from '../../app/lices/[liceId]/_components/PoolsDisclosure';
import {
  buildLicePoolSummaries,
  orderLicePoolSummaries,
  roundTitleBefore,
} from './lice-pool-focus';
import type { PoolMatchRow } from './tournament-context-types';

vi.mock('@myclash/next-i18n/client', async () => {
  const { createTranslator, getMessages } = await import('@myclash/i18n');
  return { useI18n: () => ({ t: createTranslator(getMessages('en')) }) };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../theme/ThemeProvider', () => ({
  useScoringTheme: () => ({ chromeScope: 'light', padScope: 'dark' }),
}));

const pool = (n: number, round: number, onPiste: boolean) => ({
  poolId: `p${n}`,
  poolName: `Pool ${n}`,
  round,
  matches: [{ id: `m${n}`, lice_id: onPiste ? 'lice-1' : 'lice-2' }],
});
// In the organiser's order: round 2's Pool 3 before round 1's Pool 2 on purpose.
const POOLS = [pool(3, 2, true), pool(1, 1, true), pool(4, 2, false), pool(2, 1, false)];

describe("the pad's Pool list of two pool rounds", () => {
  it("the piste's own Pools first, each part by round, a title where a round starts", () => {
    const ordered = orderLicePoolSummaries(buildLicePoolSummaries(POOLS, 'lice-1'));
    expect(ordered.map((s) => s.poolName)).toEqual(['Pool 1', 'Pool 3', 'Pool 2', 'Pool 4']);
    expect(ordered.map((_, i) => roundTitleBefore(ordered, i))).toEqual([1, 2, 1, 2]);
  });

  it('the others start again with their round title, even on the round the piste ended with', () => {
    const ordered = orderLicePoolSummaries(
      buildLicePoolSummaries([pool(1, 1, true), pool(3, 2, true), pool(4, 2, false)], 'lice-1'),
    );
    expect(ordered.map((_, i) => roundTitleBefore(ordered, i))).toEqual([1, 2, 2]);
  });

  // S2 part 3, Task 14: Pool 4 is round 2's Lower Pool; Pool 3 has no level.
  it("each Pool's header names its level", () => {
    const [summary, plain] = buildLicePoolSummaries(
      [{ ...pool(4, 2, true), tier: 'lower' as const }, pool(3, 2, true)],
      'lice-1',
    );
    const header = (s: typeof summary) =>
      renderToStaticMarkup(createElement(PoolCardHeader, { summary: s! }));
    expect(header(summary)).toContain('>Pool 4 · Lower<');
    expect(header(plain)).toContain('>Pool 3<');
  });

  it('one round: no title', () => {
    const ordered = orderLicePoolSummaries(
      buildLicePoolSummaries([pool(1, 1, true), pool(2, 1, false)], 'lice-1'),
    );
    expect(ordered.map((_, i) => roundTitleBefore(ordered, i))).toEqual([null, null]);
  });

  it('a prepared bout: each side reads "To be decided"', () => {
    const bout = {
      id: 'm1',
      lice_id: 'lice-1',
      lice_name: 'Piste 1',
      lice_number: 1,
      red_name: '',
      blue_name: '',
      red_club_abbrev: null,
      blue_club_abbrev: null,
      red_score: null,
      blue_score: null,
      winner_registration_id: null,
      winner_team_id: null,
      red_registration_id: null,
      blue_registration_id: null,
      red_team_id: null,
      blue_team_id: null,
      red_team_color: null,
      blue_team_color: null,
      status: 'scheduled',
      roundCode: 'LSW-P4-M1',
    } as unknown as PoolMatchRow;
    const html = renderToStaticMarkup(
      createElement(PoolMatchList, { matches: [bout], liceId: 'lice-1', scoringConfig: null }),
    );
    expect(html.match(/To be decided/g)).toHaveLength(2);
  });
});
