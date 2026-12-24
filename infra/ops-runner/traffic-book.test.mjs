/** What the Web traffic page remembers (ops dashboard slice 8, rulings 1636, 1637). */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  addMinute,
  asidePath,
  bookPath,
  emptyBook,
  openStrain,
  readBook,
  saveBook,
} from './traffic-book.mjs';
import { MINUTE, SLOT, calm, isoOf, run, sites } from './traffic.fixtures.mjs';

const PARIS = 'Europe/Paris';
/** A book that these minutes were written in, one after the other. */
function bookOf(minutes, book = emptyBook()) {
  minutes.forEach((minute, i) =>
    addMinute(book, minutes.slice(Math.max(0, i - 9), i + 1), minute, PARIS),
  );
  return book;
}
const at = (time) => Date.parse(time) / MINUTE;

describe('the hours and the days', () => {
  it('add up the minutes, and keep the highest load', () => {
    const book = bookOf([
      calm(SLOT, { cpu: 40, sites: sites(100, { slow: 4, errors: 1 }) }),
      calm(SLOT + 1, { cpu: 70, memory: 55, sites: sites(50, { gets: 30 }) }),
      calm(SLOT + 2, { cpu: null, memory: null, sites: sites(10) }),
      calm(SLOT + 3, { cpu: 30, sites: null }),
    ]);
    assert.equal(book.since, isoOf(SLOT));
    const [hour] = book.hours;
    assert.deepEqual(
      { ...hour, sites: hour.sites.public },
      {
        hour: '2026-12-19T09:00:00.000Z',
        read: 3,
        marked: 0,
        cpu: 70,
        memory: 55,
        nearest: null,
        sites: { requests: 160, gets: 140, slow: 4, errors: 1 },
      },
    );
    assert.deepEqual(book.days, [
      {
        day: '2026-12-19',
        read: 3,
        requests: 160,
        gets: 140,
        slow: 4,
        errors: 1,
        peakHour: '2026-12-19T09:00:00.000Z',
        peakRequests: 160,
        cpu: 70,
        memory: 55,
      },
    ]);
  });

  it('move the peak to a busier hour, and not to a quieter one', () => {
    const many = (slot, requests) => calm(slot, { sites: sites(requests) });
    const book = bookOf([many(SLOT, 100), many(SLOT + 60, 300), many(SLOT + 120, 200)]);
    const { peakHour, peakRequests } = book.days[0];
    assert.deepEqual([peakHour, peakRequests], ['2026-12-19T10:00:00.000Z', 300]);
  });

  it('count a deploy’s requests, and not its load', () => {
    const [hour] = bookOf([calm(SLOT, { marked: true, cpu: 99, memory: 99 })]).hours;
    assert.deepEqual(
      [hour.marked, hour.read, hour.cpu, hour.memory, hour.sites.public.requests],
      [1, 1, null, null, 100],
    );
  });

  it('leave a minute that was not read out: no row, never a 0', () => {
    const book = bookOf([calm(SLOT, { cpu: null, memory: null, sites: null })]);
    assert.deepEqual(book, emptyBook());
  });

  it('change the day at midnight in Paris, the clock changes included', () => {
    const days = (...times) => bookOf(times.map((time) => calm(at(time)))).days.map((d) => d.day);
    assert.deepEqual(days('2026-12-19T22:59:00Z', '2026-12-19T23:00:00Z'), [
      '2026-12-19',
      '2026-12-20',
    ]);
    // The night of 25 October has two hours called 02:00: two rows, one day.
    const october = bookOf([calm(at('2026-10-25T00:30:00Z')), calm(at('2026-10-25T01:30:00Z'))]);
    assert.deepEqual([october.hours.length, october.days.length], [2, 1]);
    // 28 March has 23 hours: it ends at 22:00 UTC.
    assert.deepEqual(days('2027-03-28T21:59:00Z', '2027-03-28T22:00:00Z'), [
      '2027-03-28',
      '2027-03-29',
    ]);
  });

  it('forget an hour after 8 days, and a day and a strain after a year', () => {
    const book = bookOf(run(SLOT, 10, { cpu: 99 }));
    bookOf([calm(SLOT + 9 * 24 * 60)], book);
    assert.deepEqual([book.hours.length, book.days.length, book.strains.length], [1, 2, 1]);
    bookOf([calm(SLOT + 367 * 24 * 60)], book);
    assert.deepEqual([book.hours.length, book.days.length, book.strains.length], [1, 2, 0]);
  });

  it('name the container that stayed closest to its limit in the hour', () => {
    const near = (percent) => ({ containers: [{ service: 'api', percent, processors: 2 }] });
    const book = bookOf([...run(SLOT, 10, near(96)), ...run(SLOT + 10, 10, near(50))]);
    assert.deepEqual(book.hours[0].nearest, { service: 'api', percent: 96, processors: 2 });
  });
});

describe('the strains', () => {
  const full = { cpu: 99 };
  it('start at the first of their 10 minutes', () => {
    const { strains } = bookOf([
      ...run(SLOT, 10, full),
      ...run(SLOT + 2, 2, { memory: 95, ...full }),
    ]);
    assert.deepEqual(strains, [
      { from: isoOf(SLOT - 9), to: isoOf(SLOT + 3), minutes: 12, reasons: ['processor'] },
    ]);
  });

  it('are one while less than 30 calm minutes part them, and their minutes count once', () => {
    const twice = (calmMinutes) => {
      const second = SLOT + calmMinutes + 10;
      return bookOf([
        ...run(SLOT, 10, full),
        ...run(SLOT + calmMinutes, calmMinutes),
        ...run(second, 10, { memory: 95 }),
      ]).strains;
    };
    assert.deepEqual(twice(29), [
      {
        from: isoOf(SLOT - 9),
        to: isoOf(SLOT + 40),
        minutes: 20,
        reasons: ['processor', 'memory'],
      },
    ]);
    assert.equal(twice(30).length, 2);
  });

  it('go over midnight as one', () => {
    const midnight = at('2026-12-19T23:05:00Z');
    const book = bookOf(run(midnight, 12, full));
    assert.deepEqual([book.strains.length, book.days.length], [1, 2]);
  });

  it('are open until 30 minutes without', () => {
    const book = bookOf(run(SLOT, 10, full));
    assert.equal(openStrain(book, SLOT).minutes, 10);
    assert.equal(openStrain(book, SLOT + 29).minutes, 10);
    assert.equal(openStrain(book, SLOT + 30), null);
    assert.equal(openStrain(emptyBook(), SLOT), null);
  });
});

describe('the file', () => {
  const temp = () => mkdtempSync(path.join(tmpdir(), 'traffic-'));
  it('goes on after the runner was replaced, and leaves no draft', async () => {
    const dir = temp();
    const said = [];
    const warn = (line) => said.push(line);
    assert.deepEqual(await readBook(dir, warn), emptyBook());
    await saveBook(dir, bookOf([calm(SLOT)]));
    const book = bookOf([calm(SLOT + 1)], await readBook(dir, warn));
    assert.equal(book.hours[0].sites.public.requests, 200);
    assert.deepEqual([said, readdirSync(path.join(dir, 'data'))], [[], ['traffic.json']]);
  });

  it('starts again when it is cut or of another shape, says so, and keeps the old one aside', async () => {
    const dir = temp();
    await saveBook(dir, bookOf([calm(SLOT)]));
    const whole = readFileSync(bookPath(dir), 'utf8');
    for (const text of [
      whole.slice(0, 90),
      '{"version":1}',
      whole.replace('"version":1', '"version":9'),
    ]) {
      writeFileSync(bookPath(dir), text);
      const said = [];
      assert.deepEqual(await readBook(dir, (line) => said.push(line)), emptyBook());
      assert.deepEqual(said, [
        'its file could not be read, and was put aside: counting starts again',
      ]);
      assert.equal(readFileSync(asidePath(dir), 'utf8'), text);
    }
  });
});
