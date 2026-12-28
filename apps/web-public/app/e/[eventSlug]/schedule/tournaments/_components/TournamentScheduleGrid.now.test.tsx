// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLOT_HEIGHT_PX } from '@myclash/schedule-core';
import type * as Ui from '@myclash/ui';
import { I18nProvider } from '../../../../../../src/i18n/I18nProvider';
import type { TournamentScheduleData } from '../_lib/schedule-grid-data';
import { TIMETABLE_FRESH_MS, TimetableAge } from './TimetableAge';
import { TournamentScheduleGrid } from './TournamentScheduleGrid';

/** The timetable on a phone, at 14:00 of a day that opens at 08:00 (UX U41). */
const clock = vi.hoisted(() => ({ nowMs: 0 }));
const wire = vi.hoisted(() => {
  const refresh = vi.fn();
  return { refresh, router: { refresh } };
});
vi.mock('next/link', () => ({ default: ({ children }: { children: unknown }) => children }));
vi.mock('next/navigation', () => ({ useRouter: () => wire.router }));
vi.mock('../../../../../../src/lib/kept-pages', () => ({ keptAt: () => null }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  useClientClock: () => ({ nowMs: clock.nowMs, simulated: false }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const READ_AT = Date.parse('2026-12-19T13:00:00Z');
const DATA: TournamentScheduleData = {
  ...{ tz: 'UTC', initialDayIndex: 0 },
  days: [
    { index: 0, dayKey: '2026-12-19' },
    { index: 1, dayKey: '2026-12-20' },
  ],
  lices: [{ id: 'l1', name: 'Piste 1', venues: null }],
  ...{ blocks: [], estimates: [], tournaments: [] },
  breaks: [0, 1].map((dayIndex) => ({
    ...{ id: `b${dayIndex}`, dayIndex, kind: 'break', label: 'Lunch', colorHex: null },
    ...{ startSlot: 48, span: 12, startTime: '12:00', endTime: '13:00' },
  })) as TournamentScheduleData['breaks'],
  startHourByDay: [8, 8],
  gridEndByDay: [120, 120],
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  wire.refresh.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const draw = (now: string, data = DATA) => {
  clock.nowMs = Date.parse(now);
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <TournamentScheduleGrid data={data} eventSlug="open" emptyLabel="Nothing" />
      </I18nProvider>,
    ),
  );
  return container.querySelector<HTMLElement>('.overflow-auto')!;
};

describe('the timetable', () => {
  it('opens half an hour above "now", and never moves what the visitor reads after that', () => {
    const box = draw('2026-12-19T14:00:00Z');
    // Six hours of twelve slots after 08:00, less the half hour.
    expect(box.scrollTop).toBe((72 - 6) * SLOT_HEIGHT_PX);
    box.scrollTop = 10;
    draw('2026-12-19T14:30:00Z');
    expect(box.scrollTop).toBe(10);
  });

  it('opens at the top of a day that is not today', () => {
    expect(draw('2026-12-12T14:00:00Z').scrollTop).toBe(0);
  });

  it('keeps the names of the pistes in view', () => {
    const box = draw('2026-12-19T14:00:00Z');
    const name = [...box.querySelectorAll('span')].find((el) => el.textContent === 'Piste 1')!;
    expect(name.parentElement!.className).toContain('sticky');
    // At the top: this Event names no venue above them.
    expect(name.parentElement!.style.top).toBe('0px');
  });
});

describe('a round on pistes 1 and 3', () => {
  it('leaves piste 2 free', () => {
    const semis: TournamentScheduleData['blocks'][number] = {
      ...{ key: 'sf', dayIndex: 0, liceIds: ['l1', 'l3'], label: 'Semi-finals', matchCount: 2 },
      ...{ tournamentName: null, tournamentColor: null, tournamentSlug: null, estimated: false },
      ...{ startIso: '2026-12-19T10:00:00Z', endIso: '2026-12-19T10:30:00Z' },
      kind: 'bracket',
    };
    const box = draw('2026-12-19T14:00:00Z', {
      ...DATA,
      lices: ['l1', 'l2', 'l3'].map((id) => ({ id, name: id, venues: null })),
      blocks: [semis],
    });
    const pieces = [...box.querySelectorAll<HTMLElement>('[title*="Semi-finals"]')];
    // Column 1 is the time ruler: piste 1 is column 2.
    expect(pieces.map((piece) => piece.style.gridColumn).sort()).toEqual(['2 / 3', '4 / 5']);
  });
});

describe('the age of the timetable', () => {
  const comeBack = async (now: number) => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    act(() =>
      root.render(
        <I18nProvider locale="en">
          <TimetableAge readAt={READ_AT} tz="Europe/Paris" />
        </I18nProvider>,
      ),
    );
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  };

  it('is said on the clock of the Event, and an old one is drawn again when the tab comes back', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response()));
    await comeBack(READ_AT + TIMETABLE_FRESH_MS);
    expect(container.textContent).toContain('14:00');
    expect(wire.refresh).toHaveBeenCalledTimes(1);
  });

  it('draws nothing again when it is a minute old at most, nor with no network', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response()));
    await comeBack(READ_AT + TIMETABLE_FRESH_MS - 1);
    expect(wire.refresh).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await comeBack(READ_AT + TIMETABLE_FRESH_MS);
    expect(wire.refresh).not.toHaveBeenCalled();
  });
});
