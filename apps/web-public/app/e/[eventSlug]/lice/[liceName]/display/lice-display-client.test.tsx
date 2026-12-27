// @vitest-environment jsdom
/**
 * The final is on the piste's TV when the organiser moves it to Piste 2. The piste's channel is filtered
 * by the piste, and Postgres sends a moved bout to its new one alone: the TV of Piste 1 heard nothing, and
 * kept the bout. So this screen also listens to the bout that it shows.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UseRealtimeOptions } from '../../../../../../src/lib/supabase-browser';
import { LiceDisplayClient } from './lice-display-client';

const told = vi.hoisted(() => ({
  channels: [] as unknown[],
  shown: 'final' as string | null,
  refresh: vi.fn(async () => undefined),
}));
vi.mock('../../../../../../src/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (options: unknown) => void told.channels.push(options),
}));
vi.mock('./use-piste-screen', () => ({
  usePisteScreen: () => ({
    board: { liceId: 'piste-1', matchId: told.shown, eventName: null, nextMatch: null },
    shown: told.shown,
    rereadSignal: 0,
    joinsLive: true,
    lastReadFailed: false,
    refresh: told.refresh,
    cardDone: () => undefined,
  }),
}));
vi.mock('../../../match/[matchId]/display/display-view', () => ({ DisplayView: () => null }));
vi.mock('./DisplayControls', () => ({ DisplayControls: () => null }));
vi.mock('./ScreenSettings', () => ({ ScreenSettings: () => null }));
vi.mock('./lice-board', () => ({ liceBoardPollMs: () => null }));
vi.mock('@myclash/ui', () => ({
  LiceWaitingDisplay: () => null,
  useDisplayMirror: () => [false, () => undefined],
}));
vi.mock('@myclash/next-i18n/client', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

let root: Root;
const channels = () => told.channels as UseRealtimeOptions[];
const boutChannel = () => channels().find(({ filter }) => filter.startsWith('id='))!;

async function open(shown: string | null) {
  told.shown = shown;
  told.channels = [];
  await act(async () => root.render(<LiceDisplayClient eventSlug="open" liceName="Piste 1" />));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  told.refresh.mockClear();
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));

describe('a bout that leaves the piste', () => {
  const change = (row: Record<string, unknown> | null) =>
    boutChannel().onEvent({ new: row, old: null, eventType: 'UPDATE' });

  it('is heard on its own row, and the piste is read again', async () => {
    await open('final');
    expect(boutChannel()).toMatchObject({
      table: 'matches',
      filter: 'id=eq.final',
      enabled: true,
      channelName: 'lice:piste-1:shown:final',
    });
    change({ id: 'final', lice_id: 'piste-2' });
    expect(told.refresh).toHaveBeenCalledTimes(1);
    change({ id: 'final', lice_id: null });
    expect(told.refresh).toHaveBeenCalledTimes(2);
  });

  it('any other change of it is the piste channel’s: one read, not two', async () => {
    await open('final');
    change({ id: 'final', lice_id: 'piste-1', presentation_step: 3 });
    expect(told.refresh).not.toHaveBeenCalled();
  });

  it('there is nothing to listen to on the waiting card', async () => {
    await open(null);
    expect(boutChannel().enabled).toBe(false);
  });
});
