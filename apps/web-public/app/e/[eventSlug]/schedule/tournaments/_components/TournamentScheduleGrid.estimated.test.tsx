import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createTranslator, messages } from '@myclash/i18n';
import type { TournamentScheduleData } from '../_lib/schedule-grid-data';
import { TournamentScheduleGrid } from './TournamentScheduleGrid';

/**
 * S4, ruling 75: the timetable a visitor sees before the draw. The Longsword's bracket has no bout
 * yet; it shows across the grid, named, with "Estimated". Its prepared round 2 shows once, as its
 * bouts placed it, with the chip too. In French, "Estimé".
 */
const locale = vi.hoisted(() => ({ now: 'en' as 'en' | 'fr' }));
vi.mock('next/link', () => ({ default: ({ children }: { children: unknown }) => children }));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api' }));
vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({ locale: locale.now, t: createTranslator(messages[locale.now]) }),
}));

const DATA: TournamentScheduleData = {
  tz: 'UTC',
  days: [{ index: 0, dayKey: '2026-12-19' }],
  lices: [{ id: 'l1', name: 'Piste 1', venues: null }],
  blocks: [
    {
      key: '0:p5',
      dayIndex: 0,
      liceIds: ['l1'],
      label: 'Pool 5',
      tournamentName: 'Longsword',
      tournamentColor: 'red',
      tournamentSlug: 'longsword',
      kind: 'pool',
      startIso: '2026-12-19T13:00:00.000Z',
      endIso: '2026-12-19T14:00:00.000Z',
      matchCount: 3,
      estimated: true,
    },
  ],
  breaks: [],
  estimates: [
    {
      id: 'bar-b',
      dayIndex: 0,
      label: 'Longsword — Bracket',
      tournamentColor: 'red',
      startSlot: 84,
      span: 12,
      startTime: '15:00',
      endTime: '16:00',
    },
  ],
  startHourByDay: [8],
  gridEndByDay: [120],
  tournaments: [{ name: 'Longsword', color: 'red', slug: 'longsword' }],
  initialDayIndex: 0,
};

const markupOf = (data: TournamentScheduleData) =>
  renderToStaticMarkup(
    createElement(TournamentScheduleGrid, { data, eventSlug: 'open', emptyLabel: 'Nothing yet' }),
  );

function draw(data: TournamentScheduleData, lang: 'en' | 'fr' = 'en') {
  locale.now = lang;
  // The text a visitor reads: the markup without its tags.
  return markupOf(data).replace(/<[^>]+>/g, '');
}

describe('a day that opens before 08:00', () => {
  it('has its first hour on the ruler, and a 13:00 block on the 13:00 row', () => {
    const blocks = [{ ...DATA.blocks[0]!, tournamentSlug: null }];
    const early = { ...DATA, blocks, estimates: [], startHourByDay: [7], gridEndByDay: [156] };
    expect(draw(early)).toContain('07:00');
    // Slot 0 is row 3; 13:00 is 6 hours of 12 slots after 07:00.
    expect(markupOf(early)).toContain('grid-row:75 / 87');
    expect(draw({ ...DATA, estimates: [] })).not.toContain('07:00');
  });
});

describe('the public timetable before the draw (ruling 75)', () => {
  it('shows a part with no bouts across the grid, named, with the chip', () => {
    const text = draw({ ...DATA, blocks: [] });
    expect(text).not.toContain('Nothing yet');
    expect(text).toContain('Longsword — Bracket (15:00–16:00)Estimated');
  });

  it("marks a prepared round's block, and only an estimated one", () => {
    expect(draw({ ...DATA, estimates: [] })).toContain('Pool 5Estimated');
    const drawn = { ...DATA, estimates: [], blocks: [{ ...DATA.blocks[0]!, estimated: false }] };
    expect(draw(drawn)).not.toContain('Estimated');
  });

  it('says it in French', () => {
    expect(draw(DATA, 'fr')).toContain('Estimé');
  });
});
