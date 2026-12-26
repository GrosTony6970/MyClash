// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchMe } from '@myclash/api-client';
import { useUnknownCaller } from './use-unknown-caller';

vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchMe: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let seen: ReturnType<typeof useUnknownCaller>;
function Probe({ signedOut }: { signedOut: boolean }) {
  seen = useUnknownCaller(signedOut);
  return null;
}
const render = (signedOut: boolean) =>
  act(async () => root.render(<Probe signedOut={signedOut} />));
beforeEach(() => {
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it('forgets who was here before it asks again: the next person of the phone is another', async () => {
  vi.mocked(fetchMe).mockResolvedValueOnce({ ok: true, data: { type: 'claimed' } } as never);
  await render(true);
  expect(seen).toBe('account');

  // She signs out: the schedule is read again, and nobody is known until `/me` answers.
  vi.mocked(fetchMe).mockReturnValueOnce(new Promise(() => undefined));
  await render(false);
  await render(true);
  expect(seen).toBeNull();
});

it('stops waiting after twenty seconds', async () => {
  vi.useFakeTimers();
  vi.mocked(fetchMe).mockImplementationOnce(
    (_base, init) =>
      new Promise((resolve) => {
        init!.signal!.addEventListener('abort', () =>
          resolve({ ok: false, kind: 'aborted' } as never),
        );
      }),
  );
  await render(true);
  expect(seen).toBeNull();
  await act(async () => vi.advanceTimersByTime(20_000));
  expect(seen).toBe('failed');
});
