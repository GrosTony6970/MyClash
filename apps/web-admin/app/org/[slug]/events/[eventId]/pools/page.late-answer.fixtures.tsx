import { act } from 'react';
import { vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type { PoolRoundState } from '@myclash/types/tournament-format';
import { ROUND1, button, serve, settle, type World } from './page.pool-rounds.fixtures';

/**
 * Two Tournaments of the Pools page whose writes wait for the test's answer, over the fixtures of one
 * (`page.pool-rounds.fixtures.tsx`): what a late answer finds (ruling 1089).
 */

const DONE = { ok: true, data: {} };

/** Reads and writes whose answers the test gives by hand, by path; a write waits always. */
export let waiting: Array<{ path: string; answer: (r?: unknown) => Promise<void> }>;

/** Two Tournaments over the one of `serve`: `t2`, "Sabre", reads the same with its own Pools. */
export function serveTwo(w: World = {}, hold: (path: string) => boolean = () => false, rounds = 2) {
  serve(w);
  waiting = [];
  const one = vi.mocked(apiRequest).getMockImplementation()!;
  vi.mocked(apiRequest).mockImplementation(async (base, path, init) => {
    const write = init?.method !== undefined && init.method !== 'GET';
    const real = write
      ? DONE
      : await one(base, path.replace('/t2/', '/t1/').replace('round=3', 'round=2'), init);
    const answer = write ? real : ofTournament(path, real as { ok: boolean; data: never }, rounds);
    if (!write && !hold(path)) return answer as never;
    return new Promise((resolve) => {
      waiting.push({
        path,
        answer: async (r = answer) => {
          await act(async () => resolve(r as never));
          await settle();
        },
      });
    });
  });
}

function ofTournament(path: string, r: { ok: boolean; data: never }, rounds: number) {
  if (path.endsWith('/events/ev1/tournaments')) {
    const [t1] = r.data as Array<{ format_json: object }>;
    const cut = { goOn: 2, by: 'overall' };
    const format_json =
      rounds === 3 ? { ...t1!.format_json, poolRounds: 3, cuts: [cut, cut] } : t1!.format_json;
    const longsword = { ...t1!, format_json };
    return { ok: true, data: [longsword, { ...longsword, id: 't2', name: 'Sabre' }] };
  }
  if (path.endsWith('/pool-rounds') && rounds === 3) {
    const states = r.data as object[];
    return { ok: true, data: [...states, { ...states[1], round: 3 }] };
  }
  return path.includes('/t2/')
    ? JSON.parse(
        JSON.stringify(r).replaceAll('"Pool ', '"Sabre Pool ').replaceAll('"id":"p', '"id":"s'),
      )
    : r;
}

/** What the page shows: its Tournament, its round, its Pools, its panel, its tab, and any question. */
export const shown = () => ({
  crumb: document.body.querySelector('h1')!.previousElementSibling!.textContent,
  round: document.body.querySelector('nav [aria-current="page"]')?.textContent,
  pools: [...document.body.querySelectorAll('button[title]')]
    .map((b) => b.textContent)
    .filter((name) => /Pool \d/.test(name ?? '')),
  panel: button('Delete round 2') !== undefined,
  question: document.body.querySelector('[role="dialog"]')?.textContent ?? null,
  tab: window.location.hash,
  alerts: [...document.body.querySelectorAll('main [role="alert"], main .text-danger')]
    .map((node) => node.textContent)
    .filter((line) => line !== 'Delete round 2' && line !== 'Delete all pools'),
});

/** From here on, the reads give round 2 as `state`; the writes are still held. */
export function serveAfter(state: PoolRoundState) {
  const held = vi.mocked(apiRequest).getMockImplementation()!;
  vi.mocked(apiRequest).mockImplementation(async (base, path, init) =>
    path === '/api/v1/tournaments/t1/pool-rounds' && !init?.method
      ? ({ ok: true, data: [ROUND1, state] } as never)
      : held(base, path, init),
  );
}
