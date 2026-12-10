/**
 * The weapon per number in the tablet's copy of a bout (slice 7c; hard rule 3; review pass 1's
 * MAJOR): Lina's tablet read the bout, the wifi dropped, the page reloads onto the copy, and the
 * label is still there. A copy kept before 7c has no field: no label, nothing else changes. A later
 * answer with no summary keeps the held list; one whose summary names none clears it. No Dexie
 * version: the list rides in the copy's JSON body.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { boutOf, type BoutRow, type BoutSummary } from '../lib/bout-read';
import { questionOf } from '../lib/fighter-picker';
import { row, summary } from '../lib/piste-read.fixtures';
import { LYON_TEAM, PARIS_TEAM, START, TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { db } from './db';
import { keepBoutsAskedAt, keptBout } from './kept-bout';

const LABELS = ['Longsword', 'Rapier', 'Sabre'];
const TEAM_ROW = row('m1', {
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
}) as unknown as BoutRow;
const SUMMARY = {
  ...summary('m1'),
  redTeam: LYON_TEAM,
  blueTeam: PARIS_TEAM,
} as unknown as BoutSummary;
const LABELLED = boutOf(TEAM_ROW, { ...SUMMARY, seatWeapons: LABELS });

const keep = (match: typeof LABELLED, askedAt: number) =>
  keepBoutsAskedAt([match], askedAt, new Map());

beforeEach(async () => {
  await db.reads.clear();
});

describe("the label in the tablet's copy of a bout", () => {
  it('is kept, and read back by the copy a reload with no network opens', async () => {
    await keep(LABELLED, 1_000);

    const kept = await keptBout('m1');
    expect(kept?.match.seatWeapons).toEqual(LABELS);
    const question = questionOf(kept!.match, [], START, {}, null);
    expect(question?.sides.map((side) => side.weapons)).toEqual([LABELS, LABELS]);
  });

  it('a copy kept before 7c has no field: no label, and the question is asked as before', async () => {
    await db.reads.put({ path: 'bout/m1', body: TEAM_BOUT, fetchedAt: 1_000 });

    const kept = await keptBout('m1');
    expect(kept?.match).not.toHaveProperty('seatWeapons');
    const question = questionOf(kept!.match, [], START, {}, null);
    expect(question?.sides).toHaveLength(2);
    expect(question?.sides.some((side) => 'weapons' in side)).toBe(false);
  });

  it('a later answer with no summary keeps the held list', async () => {
    await keep(LABELLED, 1_000);
    await keep(boutOf(TEAM_ROW, null), 2_000);

    const kept = await keptBout('m1');
    expect(kept?.readAt).toBe(2_000);
    expect(kept?.match.seatWeapons).toEqual(LABELS);
  });

  it('a later answer whose summary names no label writes none', async () => {
    await keep(LABELLED, 1_000);
    await keep(boutOf(TEAM_ROW, SUMMARY), 2_000);

    expect((await keptBout('m1'))?.match.seatWeapons).toEqual([]);
  });
});
