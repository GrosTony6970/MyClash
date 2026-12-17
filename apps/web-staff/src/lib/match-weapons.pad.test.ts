/**
 * The bout's own weapons on the pad (the Armoury, armoury plan Task 3.5; rulings 1405, 1418): the
 * bout read carries them, the held list follows the summary's word, and "Who starts?" and the
 * blind Order show a side's Match weapon beside its number, in place of the weapon per number,
 * for that bout only. A damaged copy shows no label and throws nothing (Review Focus 4).
 *
 * Lyon (red): Anna 1, Ben 2, Chloé 3. Paris (blue). Lyon's number 2 holds a rapier.
 */
import type { MatchWeapons } from '@myclash/types/seat-weapons';
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { blindSides } from '../hooks/blind-steps';
import { LYON_TEAM, PARIS_TEAM, START, TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { boutOf, withHeldMembers, type BoutRow, type BoutSummary } from './bout-read';
import { questionOf } from './fighter-picker';
import { row, summary } from './piste-read.fixtures';

const WEAPONS: MatchWeapons = { red: [null, 'Rapier'], blue: [] };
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

const bout = (more: Partial<MatchInfo>): MatchInfo => ({
  ...TEAM_BOUT,
  redTeam: LYON_TEAM,
  blueTeam: PARIS_TEAM,
  ...more,
});
const weaponsAtStart = (match: MatchInfo) =>
  questionOf(match, [], START, {}, null)?.sides.map((side) => side.weapons);

describe('the bout read carries the Match weapons', () => {
  it('a summary with them gives them; one without says none; no summary or "unknown" says nothing', () => {
    expect(boutOf(TEAM_ROW, { ...SUMMARY, matchWeapons: WEAPONS }).matchWeapons).toEqual(WEAPONS);
    expect(boutOf(TEAM_ROW, SUMMARY).matchWeapons).toBeNull();
    expect(boutOf(TEAM_ROW, null).matchWeapons).toBeUndefined();
    expect(boutOf(TEAM_ROW, { ...SUMMARY, matchWeapons: 'unknown' }).matchWeapons).toBeUndefined();
  });

  it('a held list is cleared by "none", kept by no summary and by "unknown"', () => {
    const held = boutOf(TEAM_ROW, { ...SUMMARY, matchWeapons: WEAPONS });
    expect(withHeldMembers(boutOf(TEAM_ROW, SUMMARY), held).matchWeapons).toBeNull();
    expect(withHeldMembers(boutOf(TEAM_ROW, null), held).matchWeapons).toEqual(WEAPONS);
    const unknown = boutOf(TEAM_ROW, { ...SUMMARY, matchWeapons: 'unknown' });
    expect(withHeldMembers(unknown, held).matchWeapons).toEqual(WEAPONS);
  });
});

describe('a side shows its Match weapon, in place of the weapon per number', () => {
  it('"Who starts?": red holds its rapier at number 2, blue nothing, even with a seat list', () => {
    expect(weaponsAtStart(bout({ matchWeapons: WEAPONS, seatWeapons: ['Sabre'] }))).toEqual([
      [null, 'Rapier'],
      undefined,
    ]);
  });

  it('with no Match weapons, the weapon per number as before', () => {
    expect(weaponsAtStart(bout({ seatWeapons: ['Sabre'] }))).toEqual([['Sabre'], ['Sabre']]);
    expect(weaponsAtStart(bout({ matchWeapons: null, seatWeapons: ['Sabre'] }))).toEqual([
      ['Sabre'],
      ['Sabre'],
    ]);
  });

  it('the blind Order: the same sides, each with its own list', () => {
    const sides = blindSides(bout({ matchWeapons: WEAPONS }));
    expect(sides.map((side) => side.weapons)).toEqual([[null, 'Rapier'], undefined]);
  });

  it('a damaged copy shows no label and throws nothing', () => {
    for (const damaged of ['x', 7, { red: [{}] }]) {
      const match = bout({ matchWeapons: damaged as never });
      expect(weaponsAtStart(match)).toEqual([undefined, undefined]);
    }
  });
});
