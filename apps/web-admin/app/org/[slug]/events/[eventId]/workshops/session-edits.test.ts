import { describe, expect, it } from 'vitest';
import {
  applySessionEdits,
  blankLine,
  incompleteLine,
  lineEndingTooEarly,
  linesOf,
  removedSessions,
  sessionEdits,
  takeList,
  type ExistingSession,
  type SessionLine,
} from './session-edits';

/**
 * The Workshop form's sessions (slice 2.1, rulings 515, 524, 525). "Longsword basics" runs
 * Saturday 10:00 in the Main hall, room A. The organiser adds Sunday 14:00 in the Annex, and moves
 * Saturday to 11:00. Paris is UTC+2 in June.
 */
const TZ = 'Europe/Paris';
const SATURDAY: ExistingSession = {
  id: 's-saturday',
  startsAt: '2027-06-05T08:00:00.000Z',
  endsAt: '2027-06-05T09:30:00.000Z',
  venueId: 'v-hall',
  areaId: 'a-room-a',
};
const saturdayLine: SessionLine = {
  id: 's-saturday',
  day: '2027-06-05',
  start: '10:00',
  end: '11:30',
  venueId: 'v-hall',
};

describe('linesOf', () => {
  it('gives one line per session, in the Event zone', () => {
    expect(linesOf([SATURDAY], TZ, 'v-default')).toEqual([saturdayLine]);
  });

  it("gives one blank line, with the Workshop's venue, to a Workshop with no session", () => {
    expect(linesOf([], TZ, 'v-default')).toEqual([blankLine('v-default')]);
  });
});

describe('lineEndingTooEarly', () => {
  const line = (start: string, end: string) => ({ ...saturdayLine, start, end });
  const found = (...lines: SessionLine[]) => lineEndingTooEarly(lines, TZ, 60);

  it('finds the line whose end is typed before its start, or at it', () => {
    const wrong = line('14:00', '13:00');
    expect(found(saturdayLine, wrong)).toBe(wrong);
    expect(found(line('14:00', '14:00'))).not.toBeNull();
  });

  it('takes an end in the small hours, no end, no day, and a cancelled line', () => {
    expect(found(line('23:00', '00:30'))).toBeNull();
    expect(found(line('14:00', ''))).toBeNull();
    expect(found({ ...line('14:00', '13:00'), day: '' })).toBeNull();
    expect(found({ ...line('14:00', '13:00'), cancelled: true })).toBeNull();
  });
});

// The answer of a creation was lost: the list holds the session, the line of the form has no id.
describe('takeList, a session made from a line with no id', () => {
  const typed: SessionLine = { ...blankLine(''), day: '2027-06-06', start: '14:00' };
  const stored: SessionLine = { ...typed, id: 's-new', end: '15:30', venueId: 'v-hall' };
  /** The lines after the list came, for a Workshop of 90 minutes in the hall. */
  const taken = (lines: SessionLine[], listed: SessionLine[]) =>
    takeList({ sessions: lines, shown: [] }, [], listed, {
      tz: TZ,
      durationMinutes: 90,
      venueId: 'v-hall',
    }).sessions;

  it('is known by what was sent: the length and the venue of the Workshop, when left empty', () => {
    expect(taken([typed], [stored])).toEqual([stored]);
    expect(taken([{ ...typed, end: '15:30', venueId: 'v-hall' }], [stored])).toEqual([stored]);
  });

  it('is another one with another time or venue, or when it was cancelled', () => {
    const others = [
      { ...stored, start: '14:15' },
      { ...stored, end: '16:00' },
      { ...stored, venueId: 'v-annex' },
      { ...stored, cancelled: true },
    ];
    for (const other of others) expect(taken([typed], [other])).toEqual([typed, other]);
  });

  it('takes one line each', () => {
    expect(taken([typed, typed], [stored])).toEqual([stored, typed]);
    const second = { ...stored, id: 's-second' };
    expect(taken([typed], [stored, second])).toEqual([stored, second]);
    expect(taken([blankLine('')], [stored])).toEqual([blankLine(''), stored]);
  });
});

// A line with a time and no day was dropped without a word, and a cleared start deleted the session.
describe('incompleteLine', () => {
  const found = (lines: SessionLine[], existing: ExistingSession[] = [SATURDAY], length = 60) =>
    incompleteLine(lines, existing, TZ, length);
  const sunday = { ...blankLine('v-hall'), day: '2027-06-06', start: '14:00' };

  it('says which line, and what it lacks', () => {
    expect(found([saturdayLine, { ...sunday, day: '' }])).toEqual({ number: 2, missing: 'day' });
    expect(found([saturdayLine, { ...sunday, start: '' }])).toEqual({
      number: 2,
      missing: 'start',
    });
    expect(found([{ ...blankLine('v-hall'), end: '15:00' }])).toEqual({
      number: 1,
      missing: 'dayAndStart',
    });
  });

  it('finds an existing session whose day, start or both were cleared', () => {
    expect(found([{ ...saturdayLine, day: '' }])?.missing).toBe('day');
    expect(found([{ ...saturdayLine, start: '' }])?.missing).toBe('start');
    const cleared = { ...saturdayLine, day: '', start: '', end: '' };
    expect(found([cleared])).toEqual({ number: 1, missing: 'dayAndStart' });
    // Created by a save whose reload has not landed.
    expect(found([cleared], [])).toEqual({ number: 1, missing: 'dayAndStart' });
  });

  it('asks the end of a session whose length would take it past midnight', () => {
    const late = { ...sunday, start: '23:30' };
    expect(found([late])).toEqual({ number: 1, missing: 'end' });
    expect(found([{ ...late, end: '00:30' }])).toBeNull();
  });

  it('takes a whole line, an empty new one, and a cancelled one', () => {
    const cancelled = { ...saturdayLine, day: '', start: '', cancelled: true };
    expect(found([saturdayLine, sunday, blankLine('v-hall'), cancelled])).toBeNull();
  });

  it('takes an old session that never had a time, as it stands', () => {
    const untimed = { ...SATURDAY, startsAt: null, endsAt: null };
    const [line] = linesOf([untimed], TZ, 'v-default');
    expect(found([line!], [untimed])).toBeNull();
    expect(found([{ ...line!, start: '10:00' }], [untimed])?.missing).toBe('day');
    // Another venue picked is a change, and it cannot be sent without a time.
    expect(found([{ ...line!, venueId: 'v-annex' }], [untimed])?.missing).toBe('dayAndStart');
  });
});

describe('sessionEdits', () => {
  it('sends nothing for lines that did not change', () => {
    expect(sessionEdits([saturdayLine], [SATURDAY], TZ, 90, 'v-default')).toEqual([]);
  });

  // Saturday was cancelled (ruling 527): its line is locked, and only its ✕ removes it.
  describe('a cancelled session', () => {
    const cancelled = { ...SATURDAY, status: 'cancelled' };

    it('gives a locked line, and a save sends nothing for it, whatever the line says', () => {
      const [line] = linesOf([cancelled], TZ, 'v-default');
      expect(line).toEqual({ ...saturdayLine, cancelled: true });
      const edited = { ...line!, start: '14:00', venueId: 'v-other' };
      expect(sessionEdits([edited], [cancelled], TZ, 90, 'v-default')).toEqual([]);
    });

    it('is not removed for having no time, only by its ✕', () => {
      const untimed = { ...cancelled, startsAt: null, endsAt: null };
      const lines = linesOf([untimed], TZ, 'v-default');
      expect(sessionEdits(lines, [untimed], TZ, 90, 'v-default')).toEqual([]);
      expect(sessionEdits([], [untimed], TZ, 90, 'v-default')).toEqual([
        { method: 'DELETE', sessionId: 's-saturday' },
      ]);
    });
  });

  it('leaves alone a session that runs past midnight when the form is saved again', () => {
    // 23:00 to 00:30 the next day, Paris time: a title fixed must not move its end before its start.
    const late = {
      ...SATURDAY,
      startsAt: '2027-06-05T21:00:00.000Z',
      endsAt: '2027-06-05T22:30:00.000Z',
    };
    expect(sessionEdits(linesOf([late], TZ, 'v-default'), [late], TZ, 90, 'v-default')).toEqual([]);
  });

  it('adds a new line, moves a changed one by its id keeping its room, in line order', () => {
    const lines: SessionLine[] = [
      { ...saturdayLine, start: '11:00', end: '12:30' },
      { id: null, day: '2027-06-06', start: '14:00', end: '', venueId: 'v-annex' },
    ];
    expect(sessionEdits(lines, [SATURDAY], TZ, 90, 'v-default')).toEqual([
      {
        method: 'PATCH',
        line: 0,
        sessionId: 's-saturday',
        body: {
          startTime: '2027-06-05T09:00:00.000Z',
          endTime: '2027-06-05T10:30:00.000Z',
          venueId: 'v-hall',
          areaId: 'a-room-a',
        },
      },
      {
        method: 'POST',
        line: 1,
        // No end: the Workshop's 90 minutes.
        body: {
          startTime: '2027-06-06T12:00:00.000Z',
          endTime: '2027-06-06T13:30:00.000Z',
          venueId: 'v-annex',
        },
      },
    ]);
  });

  it("takes a session to the venue picked on its line, out of the old venue's room (525)", () => {
    const [call] = sessionEdits(
      [{ ...saturdayLine, venueId: 'v-annex' }],
      [SATURDAY],
      TZ,
      90,
      'v-default',
    );
    expect(call).toMatchObject({ method: 'PATCH', body: { venueId: 'v-annex', areaId: null } });
  });

  it('removes a session whose line was removed, and none whose boxes were cleared', () => {
    expect(sessionEdits([], [SATURDAY], TZ, 90, 'v-default')).toEqual([
      { method: 'DELETE', sessionId: 's-saturday' },
    ]);
    const cleared = { ...saturdayLine, day: '' };
    expect(sessionEdits([cleared], [SATURDAY], TZ, 90, 'v-default')).toEqual([]);
    expect(removedSessions([], [SATURDAY])).toEqual([SATURDAY]);
    expect(removedSessions([cleared], [SATURDAY])).toEqual([]);
  });

  it('skips a new line with no day or start', () => {
    expect(
      sessionEdits([saturdayLine, blankLine('v-hall')], [SATURDAY], TZ, 90, 'v-default'),
    ).toEqual([]);
  });

  it("gives a new line with no venue the Workshop's venue", () => {
    const line: SessionLine = { id: null, day: '2027-06-06', start: '14:00', end: '', venueId: '' };
    expect(sessionEdits([line], [], TZ, 90, 'v-default')[0]).toMatchObject({
      method: 'POST',
      body: { venueId: 'v-default' },
    });
  });

  // A save that failed half-way, saved again before the page's list reloaded: the line created
  // the first time holds its id, and the list does not know it yet.
  it('never posts again a line that has an id', () => {
    const created: SessionLine = {
      id: 's-new',
      day: '2027-06-06',
      start: '14:00',
      end: '',
      venueId: '',
    };
    expect(sessionEdits([saturdayLine, created], [SATURDAY], TZ, 90, 'v-default')).toEqual([]);
  });
});

/**
 * A creation is no longer an upsert (0257). The organiser adds Sunday and Monday; Sunday is
 * created, Monday is refused, and the form stays open. A second save must create Monday only.
 */
describe('a save that fails half-way, saved again', () => {
  const sunday: SessionLine = {
    id: null,
    day: '2027-06-06',
    start: '14:00',
    end: '',
    venueId: 'v-hall',
  };
  const monday: SessionLine = {
    id: null,
    day: '2027-06-07',
    start: '14:00',
    end: '',
    venueId: 'v-hall',
  };

  it('creates only the session the first save did not', async () => {
    const posted: string[] = [];
    let refuseMonday = true;
    const send = async (call: Parameters<Parameters<typeof applySessionEdits>[2]>[0]) => {
      if (call.method !== 'POST') return { ok: true as const };
      const day = call.body.startTime.slice(0, 10);
      posted.push(day);
      if (day === '2027-06-07' && refuseMonday) return { ok: false as const, failure: 'refused' };
      return { ok: true as const, id: `s-${day}` };
    };

    const first = await applySessionEdits(
      sessionEdits([sunday, monday], [], TZ, 90, ''),
      [sunday, monday],
      send,
    );
    expect(first.failure).toBe('refused');
    expect(first.lines.map((l) => l.id)).toEqual(['s-2027-06-06', null]);

    refuseMonday = false;
    posted.length = 0;
    // The page's list has not reloaded yet: it still holds no session.
    await applySessionEdits(sessionEdits(first.lines, [], TZ, 90, ''), first.lines, send);
    expect(posted).toEqual(['2027-06-07']);
  });

  it("leaves a session in the Workshop's venue it was created in, at the next save", async () => {
    const line: SessionLine = { ...blankLine(''), day: '2027-06-06', start: '14:00' };
    const { lines } = await applySessionEdits(
      sessionEdits([line], [], TZ, 90, 'v-hall'),
      [line],
      async () => ({ ok: true as const, id: 's-sunday' }),
    );
    const saved: ExistingSession = {
      id: 's-sunday',
      startsAt: '2027-06-06T12:00:00.000Z',
      endsAt: '2027-06-06T13:30:00.000Z',
      venueId: 'v-hall',
      areaId: null,
    };
    // The logo was refused, the list has reloaded, and the organiser presses Save again.
    expect(sessionEdits(lines, [saved], TZ, 90, 'v-hall')).toEqual([]);
  });
});
