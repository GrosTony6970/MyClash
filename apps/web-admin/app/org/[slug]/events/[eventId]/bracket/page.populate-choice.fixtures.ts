/**
 * What the bracket page reads, for the test of its fill choice (`page.populate-choice.test.tsx`):
 * two Tournaments, each with a bracket of four filled from finished Pools and the fill choice the
 * server stored. The test file mocks `apiRequest`; `serve()` answers it.
 */
import { vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';

/** A bracket of four, its Pools finished, with the stored fill choice (null: never filled). */
export function bracket(mode: 'overall' | 'top-n-per-pool' | null, topN: number | null) {
  return {
    phaseId: 'ph1',
    phaseType: 'single_elim',
    bracketSize: 4,
    fighterCount: 4,
    byeCount: 0,
    rounds: 2,
    populateSeedingMode: mode,
    populateTopNPerPool: topN,
    totalSlots: 1,
    hasPoolPhase: true,
    poolsCompleted: true,
    slots: [
      {
        id: 's1',
        round: 1,
        position: 1,
        redFighterName: 'Ada',
        blueFighterName: 'Grace',
        redScore: null,
        blueScore: null,
        status: 'pending',
        matchId: null,
      },
    ],
  };
}

/** The server. A test changes `saved` to play another organiser. */
export const server = {
  /** Each Tournament's saved bracket. */
  saved: {} as Record<string, ReturnType<typeof bracket> | null>,
  /** The bodies "Auto-populate bracket" sent, in order. */
  fills: [] as unknown[],
  /** How many of the next bracket reads fail. */
  failingReads: 0,
};

const TOURNAMENT_PATH =
  /^\/api\/v1\/tournaments\/(t\d)(\/bracket|\/bracket-entrants|\/registrations)?$/;

export function serve() {
  server.saved = {};
  server.fills = [];
  server.failingReads = 0;
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/api/v1/events/ev1/tournaments') {
        return {
          ok: true,
          data: [
            { id: 't1', name: 'Longsword' },
            { id: 't2', name: 'Sabre' },
          ],
        };
      }
      if (path === '/api/v1/tournaments/t1/populate-bracket' && init?.method === 'POST') {
        server.fills.push(init.body);
        return { ok: true, data: { source: 'pool-standings' } };
      }
      if (path === '/api/v1/tournaments/t1/generate-bracket?force=true') {
        // A new bracket: nothing filled yet, so nothing stored.
        server.saved = { ...server.saved, t1: bracket(null, null) };
        return { ok: true, data: server.saved['t1'] };
      }
      const [, tournamentId = '', read] = TOURNAMENT_PATH.exec(path) ?? [];
      if (tournamentId && read === undefined) return { ok: true, data: { weapon: 'longsword' } };
      if (read === '/bracket' && server.failingReads > 0) {
        server.failingReads -= 1;
        return { ok: false, kind: 'network' } as never;
      }
      if (read === '/bracket') return { ok: true, data: server.saved[tournamentId] ?? null };
      if (read === '/registrations') return { ok: true, data: [] };
      // No bracket: the page reads the entrants still in (ruling 1373).
      if (read === '/bracket-entrants') return { ok: true, data: { entrantsIn: 4 } };
      if (path === '/api/v1/events/ev1/lices') return { ok: true, data: [] };
      if (path === '/api/v1/events/ev1/referee-skills') return { ok: true, data: [] };
      if (path === '/api/v1/events/ev1/referee-assignment-board') return { ok: true, data: null };
      throw new Error(`unexpected request ${path}`);
    },
  );
}

/** How many times the page read this Tournament's bracket. */
export function bracketReads(tournamentId: string): number {
  return vi
    .mocked(apiRequest)
    .mock.calls.filter(([, path]) => path === `/api/v1/tournaments/${tournamentId}/bracket`).length;
}

/** The fill's mode select: the one select that offers "top N of each Pool". */
export function modeSelect(page: HTMLElement): HTMLSelectElement {
  const found = [...page.querySelectorAll('select')].filter((select) =>
    [...select.options].some((option) => option.value === 'top-n-per-pool'),
  );
  if (found.length !== 1) throw new Error(`${found.length} fill mode selects`);
  return found[0]!;
}

/** The "Top N" box, or null while the mode is "Overall" (the page hides it then). */
export function topNBox(page: HTMLElement): HTMLInputElement | null {
  const label = [...page.querySelectorAll('label')].find(
    (candidate) => candidate.querySelector('span')?.textContent?.trim() === 'Top N',
  );
  return label?.querySelector('input') ?? null;
}
