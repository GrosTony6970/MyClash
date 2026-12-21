import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import {
  useAssignmentBoard,
  type AssignAnswer,
  type UseAssignmentBoard,
} from './useAssignmentBoard';

/**
 * What Assign on the pools, bracket and Swiss tabs sends.
 *
 * The route's body is strict and keyed by `personId` (an unclaimed referee has no user
 * id). This hook sent `userId` for months: the route refused every call, and no test read
 * the body, so Assign on those tabs never worked and nothing went red.
 */

vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const BOARD = { pools: [], unscheduledPools: [] };
const MESSAGES = { loadFailed: 'load failed', mutationFailed: 'save failed' };

let hook: UseAssignmentBoard;
function Probe({ expose }: { expose: (board: UseAssignmentBoard) => void }) {
  const board = useAssignmentBoard('ev1', MESSAGES);
  useEffect(() => {
    expose(board);
  });
  return null;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) =>
    path.endsWith('/referee-assignment-board') || path.endsWith('/referee-assignments')
      ? { ok: true, data: BOARD }
      : { ok: true, data: [] },
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <Probe expose={(board) => (hook = board)} />
      </I18nProvider>,
    );
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function assignCall() {
  return vi
    .mocked(apiRequest)
    .mock.calls.find(([, path, init]) => path.endsWith('/referee-assignments') && init?.method);
}

const PICK = {
  poolId: 'pool-1',
  slotIndex: 2,
  role: 'declarant',
  personId: 'gp-lea',
  confirm: false,
  replaces: undefined,
};
const SENT = { poolId: 'pool-1', slotIndex: 2, role: 'declarant', personId: 'gp-lea' };

describe('useAssignmentBoard.manualAssign', () => {
  it('posts the unit, its place, the role and the person, with no confirmation', async () => {
    let answer: AssignAnswer | null = null;
    await act(async () => {
      answer = await hook.manualAssign(PICK);
    });
    expect(answer).toStrictEqual({ assigned: true, refusal: null });
    expect(assignCall()?.[1]).toBe('/api/v1/events/ev1/referee-assignments');
    expect(assignCall()?.[2]?.method).toBe('POST');
    expect(assignCall()?.[2]?.body).toStrictEqual(SENT);
  });

  it('answers a refusal with its words, for the picker, and leaves the board line alone (O8)', async () => {
    vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string, init) =>
      init?.method === 'POST'
        ? ({
            ok: false,
            kind: 'http',
            status: 409,
            detail: 'Léa fights at that time',
            validationErrors: null,
            code: null,
            details: null,
          } as never)
        : { ok: true, data: path.endsWith('/referee-assignment-board') ? BOARD : [] },
    );
    let answer: AssignAnswer | null = null;
    await act(async () => {
      answer = await hook.manualAssign(PICK);
    });
    expect(answer).toStrictEqual({ assigned: false, refusal: 'Léa fights at that time' });
    expect(hook.error).toBeNull();
  });

  it('clears an older refusal line once an assignment is saved (review m2)', async () => {
    const served = vi.mocked(apiRequest).getMockImplementation()!;
    vi.mocked(apiRequest).mockImplementation(async (base, path, init) =>
      init?.method === 'DELETE'
        ? ({
            ok: false,
            kind: 'http',
            status: 500,
            detail: null,
            validationErrors: null,
            code: null,
            details: null,
          } as never)
        : served(base, path, init),
    );
    await act(async () => {
      await hook.unassign('ra-1');
    });
    expect(hook.error).toBe('save failed');
    await act(async () => {
      await hook.manualAssign(PICK);
    });
    expect(hook.error).toBeNull();
  });

  it('names whom the pick replaces when it is told, an empty list too', async () => {
    for (const replaces of [['gp-anna'], []]) {
      vi.mocked(apiRequest).mockClear();
      await act(async () => {
        await hook.manualAssign({ ...PICK, replaces });
      });
      expect(assignCall()?.[2]?.body).toStrictEqual({ ...SENT, replaces });
    }
  });

  it('sends the choice "only the empty bouts", and nothing when it is the whole', async () => {
    for (const [onlyEmptyBouts, body] of [
      [true, { ...SENT, onlyEmptyBouts: true }],
      [false, SENT],
    ] as const) {
      vi.mocked(apiRequest).mockClear();
      await act(async () => {
        await hook.manualAssign({ ...PICK, onlyEmptyBouts });
      });
      expect(assignCall()?.[2]?.body).toStrictEqual(body);
    }
  });

  it('sends the confirmation when the organiser picks from "Needs confirmation"', async () => {
    await act(async () => {
      await hook.manualAssign({ ...PICK, confirm: true });
    });
    expect(assignCall()?.[2]?.body).toStrictEqual({ ...SENT, confirm: true });
  });
});

describe('useAssignmentBoard.reload', () => {
  it('a read that lands after an assignment does not hide it', async () => {
    let land: (board: unknown) => void = () => undefined;
    const served = vi.mocked(apiRequest).getMockImplementation()!;
    vi.mocked(apiRequest).mockImplementation((base, path, init) =>
      path.endsWith('/referee-assignment-board')
        ? new Promise((resolve) => {
            land = (data) => resolve({ ok: true, data } as never);
          })
        : path.endsWith('/referee-assignments')
          ? Promise.resolve({ ok: true, data: { ...BOARD, locked: true } } as never)
          : served(base, path, init),
    );
    await act(async () => void hook.reload());
    expect(hook.loading).toBe(true);
    await act(async () => void (await hook.manualAssign(PICK)));
    expect(hook.loading).toBe(false);
    await act(async () => land({ ...BOARD, locked: false }));
    expect(hook.board?.locked).toBe(true);
    expect(hook.loading).toBe(false);
  });

  it('two reads at once: the newest one is shown, whichever lands last', async () => {
    const lands: Array<(board: unknown) => void> = [];
    vi.mocked(apiRequest).mockImplementation(
      () =>
        new Promise((resolve) => {
          lands.push((data) => resolve({ ok: true, data } as never));
        }),
    );
    await act(async () => {
      void hook.reload();
      void hook.reload();
    });
    await act(async () => lands[1]!({ ...BOARD, locked: true }));
    await act(async () => lands[0]!({ ...BOARD, locked: false }));
    expect(hook.board?.locked).toBe(true);
    expect(hook.loading).toBe(false);
  });
});

describe('useAssignmentBoard.unassign', () => {
  const answerDelete = (answer: unknown) => {
    const served = vi.mocked(apiRequest).getMockImplementation()!;
    vi.mocked(apiRequest).mockImplementation(async (base, path, init) =>
      init?.method === 'DELETE' ? (answer as never) : served(base, path, init),
    );
  };
  const takeOff = () => act(async () => hook.unassign('ra-1'));

  it('says what stayed on bouts that have started, and nothing when all of it went', async () => {
    answerDelete({ ok: true, data: { deleted: 7, stayed: 3 } });
    await takeOff();
    expect(hook.note).toBe('Bouts that have started keep their referee. Assignments kept: 3');
    answerDelete({ ok: true, data: { deleted: 1, stayed: 0 } });
    await takeOff();
    expect(hook.note).toBeNull();
    expect(hook.error).toBeNull();
  });

  it('words the refusal of a place whose every bout has started', async () => {
    const refused = { ok: false, kind: 'http', status: 409, code: 'referee_duty_started' };
    answerDelete({ ...refused, detail: 'Every bout asked about has started', details: null });
    await takeOff();
    expect(hook.error).toContain('Every bout here has started, so nothing was changed.');
    expect(hook.note).toBeNull();
  });
});
