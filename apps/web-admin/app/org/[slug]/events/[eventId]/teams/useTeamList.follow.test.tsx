import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { teamListUnchecked, useTeamList } from './useTeams';

/**
 * The team list follows its Tournament (slice 1c-2a, call 20). Switching from A (all checked) to B
 * with B's read pending must count as "not loaded", never show A's answer for B. No Tournament
 * (null) reads nothing.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

function Probe({ tournamentId }: { tournamentId: string | null }) {
  const list = useTeamList(tournamentId);
  return (
    <output data-testid="probe">{`${list.loaded}|${list.teams.length}|${teamListUnchecked(list)}`}</output>
  );
}

let root: Root | undefined;
let container: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  vi.mocked(apiRequest).mockReset();
});

async function render(tournamentId: string | null) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => {
    root!.render(<Probe tournamentId={tournamentId} />);
  });
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return document.querySelector('[data-testid="probe"]')!.textContent;
}

describe('useTeamList', () => {
  it('counts as not loaded after a switch until the new Tournament answers', async () => {
    vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) =>
      path.includes('/tournaments/a/')
        ? ({ ok: true, data: [{ id: 'x', unchecked: false }] } as never)
        : (new Promise(() => undefined) as never),
    );

    expect(await render('a')).toBe('true|1|false');
    // B's read is pending: A's "all checked" must not stand in for it.
    expect(await render('b')).toBe('false|0|true');
  });

  it('reads nothing for no Tournament', async () => {
    vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: [] } as never);

    expect(await render(null)).toBe('false|0|true');
    expect(apiRequest).not.toHaveBeenCalled();
  });
});
