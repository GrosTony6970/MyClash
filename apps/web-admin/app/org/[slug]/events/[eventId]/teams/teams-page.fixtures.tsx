/**
 * The Teams page, opened in a test: its reads, and every write it sends. The test file owns its
 * `vi.mock` calls (hoisted per file): `next/navigation` (`eventId: 'ev1'`), `next/link`,
 * `@/lib/api-url` answering `http://api.test`, and `@myclash/api-client` with `apiRequest: vi.fn()`.
 */
import { act } from 'react';
import { vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type { TeamComposition, TeamRuleFinding } from '@myclash/types/team-rules';
import { EVENT_ID, openEventPage, type, type OpenedPage } from '../archived-page.fixtures';
import EventTeamsPage from './page';

export type Answer = Awaited<ReturnType<typeof apiRequest>>;

export const TEAMS = '/api/v1/tournaments/tt-1/teams';
export const LYON = {
  id: 'team-1',
  tournamentId: 'tt-1',
  name: 'Lyon Blades',
  slug: 'lyon-blades',
  size: 3,
  seed: 1,
  color: 'blue',
  logoUrl: 'http://img.test/lyon.png',
  members: [],
  unchecked: true,
  composition: null,
  outStatus: null,
};
export const READS = {
  [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open 2026', status: 'published' },
  [`/api/v1/events/${EVENT_ID}/tournaments`]: [
    { id: 't-1', name: 'Longsword', status: 'draft', entrant_kind: 'individual' },
    {
      id: 'tt-1',
      name: 'Team Longsword',
      status: 'draft',
      color: 'red',
      entrant_kind: 'team',
      team_default_size: 4,
    },
  ],
  [TEAMS]: [LYON],
};

let page: OpenedPage | undefined;
/** Every write the page sent since it opened: method, path and body. */
export const sent: Array<{ method: string; path: string; body: unknown }> = [];

export const taken = { ok: true, data: {} } as Answer;
export const refused = (
  status: number,
  code: string | null,
  details: Record<string, unknown> | null,
) =>
  ({
    ok: false,
    kind: 'http',
    status,
    detail: 'An English reason the screen must not show.',
    code,
    details,
    validationErrors: null,
  }) as Answer;

/** Opens the page; every write answers `answer` (taken, by default), or its answer by method. */
export async function open(
  reads: Record<string, unknown> = READS,
  answer: Answer | ((method: string) => Answer) = taken,
  locale: 'en' | 'fr' = 'en',
) {
  page = await openEventPage(<EventTeamsPage />, reads, {}, { locale });
  sent.length = 0;
  const read = vi.mocked(apiRequest).getMockImplementation()!;
  vi.mocked(apiRequest).mockImplementation(async (base, path, init) => {
    if (!init?.method || init.method === 'GET') return read(base, path, init);
    sent.push({ method: init.method, path, body: init.body });
    return typeof answer === 'function' ? answer(init.method) : answer;
  });
}
export const closePage = () => page?.unmount();
export const settle = () => page!.settle();

/** How many times the page read the team list. */
export const listReads = () =>
  vi.mocked(apiRequest).mock.calls.filter(([, path, init]) => path === TEAMS && !init?.method)
    .length;

export const body = () => document.body;
export const dialog = () => body().querySelector<HTMLElement>('[role="dialog"]');
export const field = <T extends HTMLElement>(testId: string) =>
  body().querySelector<T>(`[data-testid="${testId}"]`)!;
export async function press(label: string, within: ParentNode = body()) {
  const button = [...within.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await settle();
}
export async function fill(testId: string, value: string) {
  await act(async () => type(field<HTMLInputElement>(testId), value));
}

// ── A team judged by the Team rules (`TeamsPanel.composition.test.tsx`, `.accept.test.tsx`) ─────────

const LIST = `/api/v1/events/${EVENT_ID}/tournaments`;
/** Marc's rule: the total rating is 4500 at most, an unrated Fighter counts 1200. */
export const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1200 };

export const finding = (over: Partial<TeamRuleFinding>): TeamRuleFinding => ({
  kind: 'team_rating_total',
  status: 'breaks',
  numbers: {},
  personIds: [],
  reason: null,
  acceptable: true,
  accepted: false,
  ...over,
});
export const judged = (verdict: TeamComposition['verdict'], findings: TeamRuleFinding[]) => ({
  verdict,
  findings,
  rulesUnreadable: false,
});
export const member = (personId: string, name: string, position: number | null) => ({
  personId,
  name,
  position,
  captain: false,
  checked: true,
});

export const OVER_CAP = finding({ numbers: { total: 4620, max: 4500, count: 3 } });
export const LYON_OVER = {
  ...LYON,
  members: [member('p-anna', 'Anna', 1), member('p-ben', 'Ben', 2), member('p-chloe', 'Chloé', 3)],
  composition: judged('breaks', [OVER_CAP]),
};

/** The team Tournament with `rules` and `weapon`, and `teams` (a list, or a read per call). */
export function reads(rules: unknown[], weapon: string | null, teams: unknown) {
  const tournament = READS[LIST][1]!;
  return {
    ...READS,
    [LIST]: [{ ...tournament, weapon, team_rules: rules }],
    [TEAMS]: teams,
  };
}

export const rowOf = (name: string) =>
  [...body().querySelectorAll<HTMLElement>('[data-testid="team-row"]')].find((row) =>
    row.textContent?.includes(name),
  )!;

export const hasButton = (label: string) =>
  [...body().querySelectorAll('button')].some((b) => b.textContent === label);

export const conflict = (reason: string) => refused(409, 'CONFLICT', { reason });
