import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hoursOfDay, minutesOutside } from '@myclash/schedule-core';
import { hhmmToMinutes } from '@myclash/time';
import type { SuggestConfig } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { useProgrammeSheet, type ProgrammeSheet } from './useProgrammeSheet';

/**
 * The hours of the days in the planner's sheet (rulings 1876, 1877), over a server with a memory: it holds
 * one bar on day 1, from 08:00 to 19:00, and refuses hours that would leave it outside.
 */
const SHEET = {
  dayStartTime: '08:00',
  dayEndTime: '19:00',
  dayHours: [],
  poolMatchDurationMinutes: 5,
  tournaments: [],
} as unknown as SuggestConfig;

let sheet: ProgrammeSheet;
let root: Root;
let server: { sheet: SuggestConfig; bar: [string, string] | null; puts: SuggestConfig[] };
/** Holds the answer of the next save until it is called. */
let release: (() => void) | null;
let holdNext: boolean;
const onSaved = vi.fn();
const answer = (status: number, body: object) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status < 400 ? 'application/json' : 'application/problem+json' },
  });

async function serve(_url: string, init?: RequestInit) {
  if (init?.method !== 'PUT') return answer(200, { sheet: server.sheet, tournaments: [] });
  const sent = JSON.parse(String(init.body)) as SuggestConfig;
  server.puts.push(sent);
  if (holdNext) {
    holdNext = false;
    await new Promise<void>((resolve) => (release = resolve));
  }
  const span = server.bar && {
    startMin: hhmmToMinutes(server.bar[0]),
    endMin: hhmmToMinutes(server.bar[1]),
  };
  if (!span || minutesOutside(span, hoursOfDay(sent, 0)) === 0) {
    server.sheet = sent;
    return answer(200, sent);
  }
  const outside = [{ dayIndex: 0, bouts: 0, bars: 1, sessions: 0, breaks: 0 }];
  const code = 'day_hours_not_empty';
  return answer(409, { status: 409, detail: 'English', code, details: { outside } });
}

function Probe({ onSheet }: { onSheet: (value: ProgrammeSheet) => void }) {
  const value = useProgrammeSheet({ apiUrl: 'http://api.test', eventId: 'ev1', onSaved });
  useEffect(() => void onSheet(value));
  return null;
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  server = { sheet: SHEET, bar: ['08:00', '19:00'], puts: [] };
  release = null;
  holdNext = false;
  vi.stubGlobal('fetch', vi.fn(serve));
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <Probe onSheet={(value) => (sheet = value)} />
      </I18nProvider>,
    );
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const edit = (change: Partial<SuggestConfig>) =>
  act(async () => void sheet.edit({ ...sheet.config!, ...change }, true));
const flush = () => act(() => sheet.flush());
const type = async (change: Partial<SuggestConfig>) => {
  await edit(change);
  await flush();
};

describe('hours the server refuses', () => {
  it('stay in their box with the reason, and the numbers typed with them are saved', async () => {
    await type({ dayEndTime: '17:00', poolMatchDurationMinutes: 7 });

    expect(sheet.config!.dayEndTime).toBe('17:00');
    expect(sheet.saveError).toContain('Day 1: programme bars (1)');
    // The board goes on with the hours the server has.
    expect(sheet.stored).toMatchObject({ dayEndTime: '19:00', poolMatchDurationMinutes: 7 });
    expect(sheet.stored).toEqual(server.sheet);
  });

  it('open a day at once where it is longer: Friday from 18:00 to 23:00', async () => {
    // Suggest then lays Friday's bars up to 23:00, and their save is judged by these hours.
    await type({ dayHours: [{ dayIndex: 0, start: '18:00', end: '23:00' }] });
    expect(server.sheet.dayHours).toEqual([{ dayIndex: 0, start: '08:00', end: '23:00' }]);
    server.bar = ['18:00', '23:00'];
    await flush();
    expect(server.sheet.dayHours).toEqual([{ dayIndex: 0, start: '18:00', end: '23:00' }]);
    expect(sheet.saveError).toBeNull();
  });

  it('are sent again by the next flush, once nothing stands outside them, and not after', async () => {
    await type({ dayEndTime: '17:00' });
    server.bar = null;
    await flush();
    expect(sheet.stored!.dayEndTime).toBe('17:00');
    expect(sheet.saveError).toBeNull();
    const sent = server.puts.length;
    await flush();
    expect(server.puts).toHaveLength(sent);
  });
});

describe('a number typed after hours were refused', () => {
  it('is what the next flush sends, not the sheet before it', async () => {
    await type({ dayEndTime: '17:00' });
    // Typed, and Suggest pressed within the half second a save waits.
    await type({ poolMatchDurationMinutes: 9 });
    expect(sheet.stored).toMatchObject({ dayEndTime: '19:00', poolMatchDurationMinutes: 9 });
    expect(sheet.config).toMatchObject({ dayEndTime: '17:00', poolMatchDurationMinutes: 9 });
  });

  it('is kept when it is typed while the refused save is on its way', async () => {
    holdNext = true;
    await edit({ dayEndTime: '17:00' });
    let first: Promise<void>;
    await act(async () => void (first = sheet.flush()));
    // 17:00 was a slip: corrected before its answer.
    await edit({ dayEndTime: '19:00', poolMatchDurationMinutes: 9 });
    await act(async () => {
      release!();
      await first;
    });
    await flush();
    await flush();
    expect(server.sheet).toMatchObject({ dayEndTime: '19:00', poolMatchDurationMinutes: 9 });
    expect(server.puts.at(-1)).toMatchObject({ dayEndTime: '19:00', poolMatchDurationMinutes: 9 });
  });
});

describe('a day made longer from the board', () => {
  const extend = async (dayIndex: number, isOnlyDay = false) => {
    let reason: string | null | undefined;
    await act(async () => {
      reason = await sheet.extendDay({ dayIndex, end: '20:00' }, isOnlyDay);
    });
    return reason;
  };

  it('has its own end, and the Event keeps its hours', async () => {
    expect(await extend(1)).toBeNull();
    expect(server.sheet).toMatchObject({
      dayEndTime: '19:00',
      dayHours: [{ dayIndex: 1, end: '20:00' }],
    });
    expect(sheet.stored).toEqual(server.sheet);
    expect(sheet.config).toEqual(server.sheet);
  });

  it('is the Event itself, when it has no other day', async () => {
    expect(await extend(0, true)).toBeNull();
    expect(sheet.stored).toMatchObject({
      dayStartTime: '08:00',
      dayEndTime: '20:00',
      dayHours: [],
    });
  });

  it('keeps what another organiser saved since this page opened', async () => {
    server.sheet = {
      ...SHEET,
      poolMatchDurationMinutes: 8,
      dayHours: [{ dayIndex: 0, end: '21:00' }],
    };
    await extend(1);
    expect(server.sheet).toMatchObject({
      poolMatchDurationMinutes: 8,
      dayHours: [
        { dayIndex: 0, end: '21:00' },
        { dayIndex: 1, end: '20:00' },
      ],
    });
  });

  it('keeps a number typed here within the last half second', async () => {
    await edit({ poolMatchDurationMinutes: 6 });
    await extend(1);
    expect(server.sheet.poolMatchDurationMinutes).toBe(6);
  });

  it('leaves hours typed and refused in their box, with their reason', async () => {
    await type({ dayEndTime: '17:00' });
    expect(await extend(1)).toBeNull();
    // The day is longer at once, for the drop to be made again.
    expect(server.sheet.dayHours).toContainEqual(
      expect.objectContaining({ dayIndex: 1, end: '20:00' }),
    );
    await flush();
    expect(sheet.config).toMatchObject({
      dayEndTime: '17:00',
      dayHours: [{ dayIndex: 1, end: '20:00' }],
    });
    expect(sheet.saveError).toContain('Day 1: programme bars (1)');
    expect(server.sheet.dayHours).toContainEqual(
      expect.objectContaining({ dayIndex: 1, end: '20:00' }),
    );
  });

  it('leaves a number half typed in its box, and does not save it', async () => {
    await act(async () => void sheet.edit({ ...sheet.config!, dayEndTime: '1' }, false));
    expect(await extend(1)).toBeNull();
    await flush();
    expect(sheet.config!.dayEndTime).toBe('1');
    expect(server.sheet).toMatchObject({ dayEndTime: '19:00', dayHours: [{ dayIndex: 1 }] });
  });

  it('says why when it was not saved', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        init?.method === 'PUT' ? answer(500, { status: 500, detail: 'x' }) : serve(url, init),
      ),
    );
    expect(await extend(1)).toBe('The planner sheet was not saved.');
  });
});
