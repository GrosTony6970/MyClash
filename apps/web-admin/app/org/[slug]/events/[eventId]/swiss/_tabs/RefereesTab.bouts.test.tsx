/**
 * The bouts of a Swiss round on the Referees tab (ruling 1070). The story: round 2 is over, and Marc,
 * not Paul, refereed its bout 3. Marie says so here. The board is the tab's own read, so the card
 * above the list and the list are drawn from one answer, and a save reads it again.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { SwissAdminRound, SwissAdminView } from '../useSwissAdmin';
import { RefereesTab } from './RefereesTab';

vi.mock('next/navigation', () => ({ useParams: () => ({ slug: 'club', eventId: 'ev1' }) }));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const NAMES: Record<string, string> = { a: 'Ada', b: 'Ben', c: 'Cleo', d: 'Dan' };
const match = (id: string, roundCode: string, red: string, blue: string) => ({
  id,
  roundCode,
  status: 'scheduled',
  scheduledAt: null,
  liceId: 'l-1',
  liceName: 'Piste 1',
  referees: [],
  redRegistrationId: red,
  blueRegistrationId: blue,
  redScore: null,
  blueScore: null,
});
const round = (roundNumber: number, matches: SwissAdminRound['matches']) =>
  ({ id: `r${roundNumber}`, roundNumber, matches }) as SwissAdminRound;
const VIEW = {
  rounds: [
    round(2, [
      match('m-1', 'LSW-S2-M1', 'a', 'b'),
      match('m-2', 'LSW-S2-M2', 'c', 'd'),
      match('m-gone', 'LSW-S2-M3', 'a', 'c'),
    ]),
    round(3, [match('m-9', 'LSW-S3-M1', 'a', 'd')]),
  ],
} as SwissAdminView;

const DIRECTOR = 'arbitre_declarant';
const ASSESSOR = 'arbitre_assesseur';
const person = (id: string, ...roles: string[]) => ({
  personId: `gp-${id}`,
  userId: null,
  displayName: id,
  clubLabel: null,
  qualifications: roles.map((role) => ({ role, rating: null })),
});
const CANDIDATES = [person('Paul', DIRECTOR), person('Marc', DIRECTOR), person('Anna', ASSESSOR)];

type Crew = Array<[role: string, who: string, name?: string]>;
const crew = (matchId: string, status: string, referees: Crew) => ({
  matchId,
  status,
  started: status !== 'scheduled',
  referees: referees.map(([role, who, name]) => ({
    role,
    refereeId: `gp-${who}`,
    refereeName: name ?? who,
  })),
});
const place = (slotIndex: number, role: string, held: Array<[string, number]>) => ({
  slotIndex,
  displayName: null,
  allowedSkillIds: [role],
  role,
  assignment: held[0] ? { id: `d-${slotIndex}`, displayName: held[0][0] } : null,
  holders: held.map(([name, bouts]) => ({ personId: `gp-${name}`, displayName: name, bouts })),
  boutsHeld: held.reduce((sum, [, bouts]) => sum + bouts, 0),
  missingReasons: [],
  candidates: { recommended: [], warning: [], blocked: [] },
});
const unit = (swissRound: number, over: Record<string, unknown>) => ({
  id: `swiss-r${swissRound}-l1`,
  name: `LSW-S${swissRound}`,
  tournamentId: 't1',
  tournamentName: 'Longsword',
  liceId: null,
  scheduledStart: null,
  scheduledEnd: null,
  kind: 'swiss',
  swissRound,
  swissRoundId: `r${swissRound}`,
  members: [],
  ...over,
});
/** Round 2 is over, Paul on both its bouts, or as `first` says on the first one. Round 3 waits. */
const board = (first: Crew = [[DIRECTOR, 'Paul']], over: Record<string, unknown> = {}) => ({
  pools: [],
  unscheduledPools: [
    unit(2, {
      boutCount: 2,
      everyBoutStarted: true,
      roleSlots: [
        place(
          1,
          DIRECTOR,
          first[0]?.[1] === 'Paul'
            ? [['Paul', 2]]
            : [
                ['Paul', 1],
                ['Marc', 1],
              ],
        ),
        place(2, ASSESSOR, []),
      ],
      boutCrews: [crew('m-1', 'completed', first), crew('m-2', 'completed', [[DIRECTOR, 'Paul']])],
    }),
    unit(3, {
      boutCount: 1,
      roleSlots: [place(1, DIRECTOR, []), place(2, ASSESSOR, [])],
      boutCrews: [crew('m-9', 'scheduled', [])],
    }),
  ],
  candidates: CANDIDATES,
  locked: false,
  ...over,
});

let served: unknown;
let answers: unknown[] = [];
let container: HTMLDivElement;
let root: Root;

async function draw(first = served ?? board(), isReadOnly = false) {
  served = first;
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <RefereesTab
            eventId="ev1"
            tournamentId="t1"
            swiss={{ view: VIEW, nameOf: (id) => NAMES[id ?? ''] ?? '' }}
            isReadOnly={isReadOnly}
          />
        </ToastProvider>
      </I18nProvider>,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  served = undefined;
  answers = [];
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string, init) => {
    if (init?.method === 'PUT') return (answers.shift() ?? { ok: true, data: {} }) as never;
    return {
      ok: true,
      data: path.endsWith('/referee-assignment-board') ? served : [],
    } as never;
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const choice = (label: string) =>
  container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
const shown = (label: string) => choice(label).selectedOptions[0]?.textContent;
async function pick(label: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
      choice(label),
      value,
    );
    choice(label).dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const button = (name: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith(name));
const writes = () =>
  vi
    .mocked(apiRequest)
    .mock.calls.filter(([, , init]) => init?.method === 'PUT')
    .map(([, path, init]) => [path, init?.body]);
const PATH = '/api/v1/matches/m-1/referee-role-assignments';
const refusal = (level: 'discouraged' | 'impossible') => ({
  ok: false,
  kind: 'http',
  status: 409,
  code: level === 'impossible' ? 'referee_impossible' : 'referee_needs_confirmation',
  detail: 'API',
  details: {
    level,
    reasons: [
      {
        code: level === 'impossible' ? 'own_match' : 'own_pool',
        level,
        against: { kind: 'match', id: 'm-1', label: 'Longsword · LSW-S2' },
        confirmed: false,
      },
    ],
  },
});
const D1 = 'Lead referee, bout LSW-S2-M1';
const D2 = 'Lead referee, bout LSW-S2-M2';
const rowOf = (label: string) => choice(label).closest('li')!;

describe('the bouts of a round', () => {
  it('a fought round is open: each live bout with its code, piste, Fighters, status and choices', async () => {
    await draw();
    const rows = [...container.querySelectorAll('li')].filter((li) => li.querySelector('select'));
    expect(rows.map((row) => row.querySelector('p')?.textContent)).toEqual([
      'LSW-S2-M1Ada – BenPiste 1Completed',
      'LSW-S2-M2Cleo – DanPiste 1Completed',
    ]);
    expect(
      [...rows[0]!.querySelectorAll('select')].map((s) => s.getAttribute('aria-label')),
    ).toEqual([D1, 'Assessor referee, bout LSW-S2-M1']);
    expect(shown(D1)).toBe('Paul');
    // Only who has the role is offered; nobody is a choice too.
    expect([...choice(D1).options].map((o) => o.textContent)).toEqual(['None', 'Paul', 'Marc']);
    expect(container.textContent).not.toContain('LSW-S2-M3');
  });

  it('a round that waits is closed, and opens', async () => {
    await draw();
    const toggles = [...container.querySelectorAll('button[aria-expanded]')];
    expect(toggles.map((b) => [b.textContent, b.getAttribute('aria-expanded')])).toEqual([
      ['Referees bout by bout (2)', 'true'],
      ['Referees bout by bout (1)', 'false'],
    ]);
    await act(async () => (toggles[1] as HTMLButtonElement).click());
    expect(choice('Lead referee, bout LSW-S3-M1').value).toBe('');
  });

  it('two assessors on one bout both show, and somebody off the referee list too', async () => {
    await draw(
      board([
        [DIRECTOR, 'Gone', ''],
        [ASSESSOR, 'Leo'],
        [ASSESSOR, 'Anna'],
      ]),
    );
    expect(shown('Assessor referee, bout LSW-S2-M1')).toBe('Anna, Leo');
    expect(shown(D1)).toBe('Unknown referee');
  });

  it('offers no "Clear the round" once every bout has started', async () => {
    await draw();
    expect(
      [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Clear round'),
    ).toHaveLength(1);
  });
});

describe('one bout corrected', () => {
  it('a fought bout is saved, and the card and the list say the same thing', async () => {
    await draw();
    served = board([[DIRECTOR, 'Marc']]);
    await pick(D1, 'gp-Marc');
    expect(writes()).toEqual([[PATH, { role: DIRECTOR, refereeId: 'gp-Marc' }]]);
    expect(shown(D1)).toBe('Marc');
    expect(shown('Lead referee, bout LSW-S2-M2')).toBe('Paul');
    expect(container.textContent).toContain('Marc1 of 2 bouts');
    expect(container.textContent).toContain('Paul1 of 2 bouts');
  });

  it('one role of one bout can be cleared', async () => {
    await draw();
    await pick(D1, '');
    expect(writes()).toEqual([[PATH, { role: DIRECTOR, refereeId: null }]]);
  });

  it('a Discouraged one is asked, stays chosen meanwhile, and is sent again confirmed', async () => {
    await draw();
    answers = [refusal('discouraged')];
    await pick(D1, 'gp-Marc');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'This referee needs your confirmation:',
    );
    expect(shown(D1)).toBe('Marc');
    served = board([[DIRECTOR, 'Marc']]);
    await act(async () => button('Assign anyway')!.click());
    expect(writes()[1]).toEqual([PATH, { role: DIRECTOR, refereeId: 'gp-Marc', confirm: true }]);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(shown(D1)).toBe('Marc');
  });

  it('the answer stands in the row it is about, and a change on another row leaves it there', async () => {
    await draw();
    answers = [refusal('discouraged'), refusal('impossible')];
    await pick(D1, 'gp-Marc');
    const asked = rowOf(D1).querySelector('[role="alert"]');
    expect(asked?.textContent).toContain('This referee needs your confirmation:');
    expect(rowOf(D2).querySelector('[role="alert"]')).toBeNull();

    await pick(D2, 'gp-Marc');
    expect(rowOf(D2).querySelector('[role="alert"]')?.textContent).toContain(
      'This referee cannot take it:',
    );
    expect(rowOf(D1).querySelector('[role="alert"]')).toBe(asked);
    expect(shown(D1)).toBe('Marc');
    await act(async () => button('Assign anyway')!.click());
    expect(writes().at(-1)).toEqual([
      PATH,
      { role: DIRECTOR, refereeId: 'gp-Marc', confirm: true },
    ]);
  });

  it('two choices in a row: the first answer does not put back the second choice', async () => {
    await draw();
    const landed: Array<(answer: unknown) => void> = [];
    answers = [0, 1].map(() => new Promise((resolve) => landed.push(resolve)));
    await pick(D1, 'gp-Marc');
    await pick(D1, '');
    await act(async () => landed[0]!({ ok: true, data: {} }));
    // The board still says Paul: the second choice is not settled.
    expect(shown(D1)).toBe('None');
    served = board([]);
    await act(async () => landed[1]!({ ok: true, data: {} }));
    expect(shown(D1)).toBe('None');
    served = board([[DIRECTOR, 'Paul']]);
    await pick(D1, 'gp-Paul');
    expect(shown(D1)).toBe('Paul');
  });

  it('cancelled, the choice goes back to who was there', async () => {
    await draw();
    answers = [refusal('discouraged')];
    await pick(D1, 'gp-Marc');
    await act(async () => button('Cancel')!.click());
    expect(shown(D1)).toBe('Paul');
    expect(writes()).toHaveLength(1);
  });

  it('an Impossible one is refused in words, and the choice goes back', async () => {
    await draw();
    answers = [refusal('impossible')];
    await pick(D1, 'gp-Marc');
    const alert = container.querySelector('[role="alert"]')!.textContent;
    expect(alert).toContain('This referee cannot take it:');
    expect(alert).toContain('fights in this bout');
    expect(button('Assign anyway')).toBeUndefined();
    expect(shown(D1)).toBe('Paul');
  });
});

it('the code of each bout opens its page (UX U2)', async () => {
  await draw();
  const link = [...container.querySelectorAll('a')].find((a) => a.textContent === 'LSW-S2-M1')!;
  expect(link.getAttribute('href')).toBe('/org/club/events/ev1/matches/m-1');
});

describe('when nothing may be changed', () => {
  const EXPLAINED = 'Change the referee of one bout here, a fought one too.';

  it('a locked board: the choices are off, and the list says why', async () => {
    await draw(board(undefined, { locked: true }));
    expect(choice(D1).disabled).toBe(true);
    expect(container.textContent).toContain(
      'Referee assignments are locked. Unlock them on the Referees page first.',
    );
    expect(container.textContent).not.toContain(EXPLAINED);
  });

  it('an archived Event: the choices are off, and nothing invites to change', async () => {
    await draw(board(), true);
    expect(choice(D1).disabled).toBe(true);
    expect(container.textContent).not.toContain(EXPLAINED);
  });

  it('else they are on', async () => {
    await draw();
    expect(choice(D1).disabled).toBe(false);
    expect(container.textContent).toContain(EXPLAINED);
  });
});
