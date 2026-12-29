import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveBoardAccount } from '@/lib/live-board/types';
import { BoardScorerPicker } from './BoardScorerPicker';

vi.mock('@myclash/ui', () => ({ useToast: () => ({ info: vi.fn() }) }));

const account = (name: string, over: Partial<LiveBoardAccount> = {}): LiveBoardAccount => ({
  accountId: name,
  name,
  username: null,
  status: 'active',
  canScore: true,
  lastSeenAt: null,
  liceIds: [],
  ...over,
});

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('BoardScorerPicker', () => {
  // A volunteer put on a piste from here took the real scorekeeper's place, and could not score.
  it('offers the accounts that can score, and "No scorer"', () => {
    act(() =>
      root.render(
        <BoardScorerPicker
          liceId="L1"
          currentAccountId="Marie"
          accounts={[
            account('Marie'),
            account('Desk', { canScore: false }),
            account('Gone', { status: 'disabled', canScore: false }),
            account('Tom'),
          ]}
          onAssign={async () => []}
          t={((key: string) => key) as never}
        />,
      ),
    );
    const options = [...host.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toEqual(['Marie', 'Tom', 'organizer.live.reassign.none']);
    expect(host.querySelector('select')?.value).toBe('Marie');
  });
});
