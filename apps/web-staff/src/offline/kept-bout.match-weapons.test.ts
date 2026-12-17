/**
 * The bout's own weapons in the tablet's copy (the Armoury, armoury plan Task 3.5; hard rule 3):
 * kept in the copy's JSON body (no Dexie version), read back by a reload with no network; a later
 * answer whose summary says none clears them, one with no summary or "unknown" keeps them. A copy
 * kept before this slice has no field and reads as before.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { boutOf, type BoutRow, type BoutSummary } from '../lib/bout-read';
import { questionOf } from '../lib/fighter-picker';
import { row, summary } from '../lib/piste-read.fixtures';
import { LYON_TEAM, PARIS_TEAM, START, TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { db } from './db';
import { keepBoutsAskedAt, keptBout } from './kept-bout';

const WEAPONS = { red: [null, 'Rapier'], blue: ['Sabre'] };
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
const ARMED = boutOf(TEAM_ROW, { ...SUMMARY, matchWeapons: WEAPONS });

const keep = (match: typeof ARMED, askedAt: number) =>
  keepBoutsAskedAt([match], askedAt, new Map());

beforeEach(async () => {
  await db.reads.clear();
});

describe("the Match weapons in the tablet's copy of a bout", () => {
  it('are kept, and read back by the copy a reload with no network opens', async () => {
    await keep(ARMED, 1_000);
    const kept = await keptBout('m1');
    expect(kept?.match.matchWeapons).toEqual(WEAPONS);
    const question = questionOf(kept!.match, [], START, {}, null);
    expect(question?.sides.map((side) => side.weapons)).toEqual([[null, 'Rapier'], ['Sabre']]);
  });

  it('a later summary that names none clears them; no summary and "unknown" keep them', async () => {
    await keep(ARMED, 1_000);
    await keep(boutOf(TEAM_ROW, null), 2_000);
    expect((await keptBout('m1'))?.match.matchWeapons).toEqual(WEAPONS);
    await keep(boutOf(TEAM_ROW, { ...SUMMARY, matchWeapons: 'unknown' }), 3_000);
    expect((await keptBout('m1'))?.match.matchWeapons).toEqual(WEAPONS);
    await keep(boutOf(TEAM_ROW, SUMMARY), 4_000);
    expect((await keptBout('m1'))?.match.matchWeapons).toBeNull();
  });

  it('a copy kept before the Armoury has no field, and the question is asked as before', async () => {
    await db.reads.put({ path: 'bout/m1', body: TEAM_BOUT, fetchedAt: 1_000 });
    const kept = await keptBout('m1');
    expect(kept?.match).not.toHaveProperty('matchWeapons');
    const question = questionOf(kept!.match, [], START, {}, null);
    expect(question?.sides.some((side) => 'weapons' in side)).toBe(false);
  });
});
