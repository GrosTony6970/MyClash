/**
 * The Fighter on the piste, under the team's name on the pad (slice 2b, call 9).
 *
 * Lyon fight Paris, a relay. Anna started for Lyon. At a halt the official changes her for Chloé,
 * with no wifi at the table: the line says Chloé at once. The wifi comes back and the change is
 * sent; the line still says Chloé, before the next read of the line-ups (call 3: the screen reads
 * the tablet's merged copy, never the raw answer of a read).
 *
 * web-staff has no React test setup: the line is drawn on the server renderer, with the words
 * stood in (a key, then its values).
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lineupRow } from '../hooks/who-starts.fixtures';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { readLineupUnion, type UnionRow } from '../offline/kept-lineups';
import { queueLineup } from '../offline/lineup-queue';
import type { QueuedSide } from '../offline/queued-side';
import { SyncEngine } from '../offline/sync';
import { API_URL, BOUT, mockServer } from '../offline/sync.press.fixtures';
import { OnPisteLine } from './OnPisteLine';

vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}(${Object.values(values).join(',')})` : key,
  }),
}));

const LYON: QueuedSide = { kind: 'team', id: 'team-lyon' };
const BUTTON = createElement('button', { type: 'button' }, 'change');

const drawn = (side: QueuedSide | null, rows: readonly UnionRow[], button?: ReactNode) =>
  renderToStaticMarkup(createElement(OnPisteLine, { side, rows }, button));
/** The line's words, or null when nothing is drawn. The E2E specs find it by its test id too. */
const line = (html: string) =>
  /<p data-testid="on-piste-line"[^>]*>([^<]*)<\/p>/.exec(html)?.[1] ?? null;
/**
 * What the screen reads of the tablet between two reads of the server: `useLineups` shows this one
 * read after every outcome (its own tests: `useLineups.test.ts`, the one file that may call it).
 */
const tablet = () => readLineupUnion('m1');

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.synced.clear(), db.rejected.clear()]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the on-piste line', () => {
  it('names the Fighter on the piste for this team', () => {
    const rows = [lineupRow(), lineupRow({ id: 'lu-2', teamId: 'team-paris', name: 'Marc' })];

    expect(line(drawn(LYON, rows))).toBe('scoring.onPiste.line(Anna)');
  });

  it('says "Fighter n" for a number with no named member, and "Seat n (removed)"', () => {
    const empty = lineupRow({ position: 3, teamSlotId: null, name: null });
    const removed = lineupRow({ position: 2, teamSlotId: 'slot-x', name: null, removed: true });

    expect(line(drawn(LYON, [empty]))).toBe('scoring.onPiste.line(scoring.onPiste.emptySeat(3))');
    const html = drawn(LYON, [removed]);
    expect(line(html)).toBe('scoring.onPiste.line(scoring.onPiste.removedSeat(2))');
    expect(html).not.toContain('slot-x');
  });

  // Ruling 1188: a bout in play with no line-up; "Change fighter" writes the first one.
  it('says "—" for a team with names and no line-up yet, with "Change fighter" on the line', () => {
    const html = drawn(LYON, [], BUTTON);

    expect(line(html)).toBe('scoring.onPiste.line(—)');
    expect(html).toMatch(/<\/p><button type="button">change<\/button><\/div>$/);
  });

  it('draws nothing for a team with no names and no line-up, nor for a Fighter', () => {
    expect(drawn(LYON, [])).toBe('');
    expect(drawn({ kind: 'registration', id: 'reg-1' }, [lineupRow()], BUTTON)).toBe('');
    expect(drawn(null, [lineupRow()], BUTTON)).toBe('');
  });
});

describe('the line follows the tablet', () => {
  it('names Chloé as soon as her change is written, with no network', async () => {
    await keepList('m1', 'lineups', [lineupRow()]);
    const offline = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    vi.stubGlobal('fetch', offline);
    expect(line(drawn(LYON, await tablet()))).toBe('scoring.onPiste.line(Anna)');

    await queueLineup({
      matchId: 'm1',
      bout: BOUT,
      teamIds: ['team-lyon', 'team-paris'],
      pick: {
        teamId: 'team-lyon',
        teamName: 'Lyon',
        position: 2,
        teamSlotId: 'slot-chloe',
        name: 'Chloé',
      },
    });

    expect(line(drawn(LYON, await tablet()))).toBe('scoring.onPiste.line(Chloé)');
    expect(offline).not.toHaveBeenCalled();
  });

  it('still names her after her change is sent, before the next read', async () => {
    await keepList('m1', 'lineups', [lineupRow()]);
    const chloe = {
      teamId: 'team-lyon',
      teamName: 'Lyon',
      position: 2,
      teamSlotId: 'slot-chloe',
      name: 'Chloé',
    };
    await queueLineup({
      matchId: 'm1',
      bout: BOUT,
      teamIds: ['team-lyon', 'team-paris'],
      pick: chloe,
    });
    const { calls } = mockServer();

    await new SyncEngine(API_URL).drain();

    expect(calls).toEqual(['lineups m1 team-lyon 2 2']);
    expect(await db.outbox.count(), 'the change left the queue').toBe(0);
    // The server's answer names her row; the queued row is gone.
    expect(line(drawn(LYON, await tablet()))).toBe('scoring.onPiste.line(name of slot-chloe)');
  });
});

describe('the scoring column', () => {
  const column = readFileSync(join(__dirname, 'ScoringColumn.tsx'), 'utf8');

  it('mounts the line under the name, from the bout’s one line-up read, the button on it', () => {
    expect(column).toMatch(
      /<OnPisteLine side=\{boutSide\} rows=\{scoring\.lineups\}>\s+\{!readOnly && changeFighter\}\s+<\/OnPisteLine>/,
    );
    expect(column.match(/changeFighter\}/g)).toHaveLength(1);
  });
});
