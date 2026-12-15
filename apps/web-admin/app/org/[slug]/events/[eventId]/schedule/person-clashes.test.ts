/**
 * The board's person check (rulings 1105, 1131): one Person of the Event in two places at once
 * through two of her sides, with a whole Pool, Swiss phase or bracket as one busy block. The
 * fixtures and why they look the way they do: person-clashes.fixtures.ts.
 */
import { describe, expect, it } from 'vitest';
import { poolBarKey } from '@myclash/schedule-core';
import { detectConflicts } from './conflict-detection';
import type { PersonClashMatch } from './person-clashes';
import {
  ANNA,
  TZ,
  at,
  check,
  longswordBracket,
  longswordPool,
  lyonBout,
  rapierPool,
  side,
} from './person-clashes.fixtures';

/** The side-key check over the same bouts (the cards carry the fighters' names; none here). */
const sideCheck = (matches: PersonClashMatch[]) =>
  detectConflicts(
    matches.map((m) => ({ ...m, redFighterName: null, blueFighterName: null })),
    TZ,
    'Unknown fighter',
  );

const BEN = { personId: 'p-ben', personName: 'Ben Okafor' };

/**
 * Anna fights in Pool 1 · Longsword Open (piste 1, its bouts 13:30–15:00, hers at 13:30 and
 * 14:40) and for team Lyon (piste 3, 14:10–14:25). None of her own bouts meet Lyon's: only the
 * block rule sees her busy for her whole Pool.
 */
const longswordPool1 = [
  longswordPool('LS1', '13:30', { redSideId: 'reg-anna' }),
  ...['13:40', '13:50', '14:00', '14:10', '14:20', '14:30'].map((hhmm, i) =>
    longswordPool(`LS${i + 2}`, hhmm),
  ),
  longswordPool('LS8', '14:40', { blueSideId: 'reg-anna' }),
  longswordPool('LS9', '14:50'),
];
const annaSides = [side('reg-anna', ANNA), side('team-lyon', ANNA, BEN), side('team-paris')];

describe('personClashes — the block rule', () => {
  it("finds Anna in her Pool while team Lyon fights, though none of her bouts meet Lyon's", () => {
    const lines = check([...longswordPool1, lyonBout('T1', '14:10')], annaSides);

    expect(lines).toEqual([
      {
        personName: 'Anna Roux',
        matchA: 'Pool 1 · Longsword Open',
        matchB: 'Pool A · Team Cup',
        // Her own bouts in both blocks: what the grid tints, never every card of the Pool.
        matchIds: ['LS1', 'LS8', 'T1'],
        // The overlap starts with Lyon's bout, on New York's clock.
        time: '14:10',
      },
    ]);
  });

  it('moves the span with a moved bout', () => {
    // Her Pool ends at 14:00; Lyon fights at 14:10.
    const pool = longswordPool1.slice(0, 3);
    expect(check([...pool, lyonBout('T1', '14:10')], annaSides)).toEqual([]);

    // Somebody else's last bout moved from 13:50 to 14:05: her Pool now runs to 14:15.
    const moved = [...pool.slice(0, 2), { ...pool[2]!, scheduledAt: at('14:05') }];
    expect(check([...moved, lyonBout('T1', '14:10')], annaSides).map((l) => l.time)).toEqual([
      '14:10',
    ]);
  });

  it("stretches her Pool to the end of its Tournament's Pool bar", () => {
    const pool = longswordPool1.slice(0, 3); // ends 14:00
    const bar = { startMs: Date.parse(at('13:00')), endMs: Date.parse(at('15:00')) };
    const matches = [...pool, lyonBout('T1', '14:10')];

    expect(check(matches, annaSides, new Map([[poolBarKey('t-ls', 1), [bar]]]))).toHaveLength(1);
    expect(check(matches, annaSides, new Map([[poolBarKey('t-team-other', 1), [bar]]]))).toEqual(
      [],
    );
  });

  it("never stretches a round 1 Pool to round 2's bar (0314)", () => {
    // Round 2's bar runs 13:00 to 15:00; her round 1 Pool ends at 14:00, Lyon fights at 14:10.
    const pool = longswordPool1.slice(0, 3);
    const bar = { startMs: Date.parse(at('13:00')), endMs: Date.parse(at('15:00')) };
    const matches = [...pool, lyonBout('T1', '14:10')];
    expect(check(matches, annaSides, new Map([[poolBarKey('t-ls', 2), [bar]]]))).toEqual([]);
    const second = matches.map((m) => (m.poolId ? { ...m, poolRound: 2 } : m));
    expect(check(second, annaSides, new Map([[poolBarKey('t-ls', 2), [bar]]]))).toHaveLength(1);
  });

  it('leaves a voided bout out: a block where her only bout is voided is not hers', () => {
    const matches = [
      longswordPool('LS1', '14:00', { redSideId: 'reg-anna', status: 'voided' }),
      longswordPool('LS2', '14:10'),
      lyonBout('T1', '14:10'),
    ];
    expect(check(matches, annaSides)).toEqual([]);
  });
});

describe('personClashes — her sides', () => {
  it('finds one Person on two Registrations booked at once', () => {
    const lines = check(
      [
        longswordBracket('QF1', '10:00', { redSideId: 'reg-anna-ls' }),
        rapierPool('RP1', '10:05', { blueSideId: 'reg-anna-rp' }),
      ],
      [side('reg-anna-ls', ANNA), side('reg-anna-rp', ANNA)],
    );
    expect(lines.map((l) => [l.matchA, l.matchB, l.time])).toEqual([
      ['Elimination · Longsword Open', 'Pool 1 · Rapier Open', '10:05'],
    ]);
  });

  it('names a Swiss phase as a block', () => {
    const lines = check(
      [
        longswordBracket('S1', '10:00', {
          phaseType: 'swiss',
          phaseId: 'ph-ls-swiss',
          redSideId: 'reg-anna-ls',
        }),
        rapierPool('RP1', '10:05', { blueSideId: 'reg-anna-rp' }),
      ],
      [side('reg-anna-ls', ANNA), side('reg-anna-rp', ANNA)],
    );
    expect(lines.map((l) => l.matchA)).toEqual(['Swiss · Longsword Open']);
  });

  it('counts a Reserve: she is on her team’s side', () => {
    // Zoé holds no Slot; the list names her on team Lyon's side all the same (ruling 1106).
    const zoe = { personId: 'p-zoe', personName: 'Zoé Martin' };
    const lines = check(
      [rapierPool('RP1', '14:15', { redSideId: 'reg-zoe' }), lyonBout('T1', '14:10')],
      [side('reg-zoe', zoe), side('team-lyon', BEN, zoe)],
    );
    expect(lines.map((l) => [l.personName, l.time])).toEqual([['Zoé Martin', '14:15']]);
  });

  it('says nothing about a team with nobody named, or a side the list does not hold', () => {
    const matches = [
      rapierPool('RP1', '14:15', { redSideId: 'reg-anna', blueSideId: 'reg-stranger' }),
      lyonBout('T1', '14:10', { blueSideId: 'reg-stranger' }),
    ];
    // An empty Slot names nobody; `reg-stranger` is not on the list (the side-key check has it).
    expect(check(matches, [side('reg-anna', ANNA), side('team-lyon'), side('team-paris')])).toEqual(
      [],
    );
    expect(sideCheck(matches)).toHaveLength(1);
  });

  it('never prints an id: a blank name reads as the unknown label', () => {
    const blank = { personId: 'p-6f1e9f42', personName: '  ' };
    const lines = check(
      [rapierPool('RP1', '14:15', { redSideId: 'reg-x' }), lyonBout('T1', '14:10')],
      [side('reg-x', blank), side('team-lyon', blank)],
    );
    expect(lines.map((l) => l.personName)).toEqual(['Unknown fighter']);
  });
});

/**
 * A pair she holds through one side is that side's, and the side-key check says it once
 * (`conflict-detection.ts`): team Lyon's four members are not four more lines.
 */
describe('personClashes — a side said once', () => {
  it('gives a team of four in two bouts at once one line, not five', () => {
    const members = ['a', 'b', 'c', 'd'].map((n) => ({
      personId: `p-${n}`,
      personName: `Member ${n}`,
    }));
    // Each member also fights on her own, far from Lyon's bouts: each is a person on two sides.
    const own = members.map((m, i) =>
      rapierPool(`RP${i}`, '18:00', { redSideId: `reg-${m.personId}` }),
    );
    const matches = [
      ...own,
      lyonBout('T1', '14:10'),
      lyonBout('T2', '14:10', { liceId: 'lice-4', blueSideId: 'team-nice' }),
    ];
    const sides = [
      side('team-lyon', ...members),
      ...members.map((m) => side(`reg-${m.personId}`, m)),
    ];

    expect(check(matches, sides)).toEqual([]);
    expect(sideCheck(matches)).toHaveLength(1);
  });
});

/**
 * Out of the bracket: Anna lost her semi-final at 11:00 (`outcome`, the stored winner). The
 * bracket runs on to its final at 14:00; her Rapier Pool is at 13:00.
 */
describe('personClashes — a bracket until she is out', () => {
  const qf = longswordBracket('QF', '10:00', {
    redSideId: 'reg-anna-ls',
    status: 'completed',
    outcome: { red: 'win', blue: 'loss' },
  });
  const sf = (outcome: 'win' | 'loss') =>
    longswordBracket('SF', '11:00', {
      redSideId: 'reg-anna-ls',
      status: 'completed',
      outcome: { red: outcome, blue: outcome === 'win' ? 'loss' : 'win' },
    });
  const final = longswordBracket('F', '14:00');
  const rapier = rapierPool('RP1', '13:00', { redSideId: 'reg-anna-rp' });
  const sides = [side('reg-anna-ls', ANNA), side('reg-anna-rp', ANNA)];

  it('frees her once a lost bout put her out', () => {
    expect(check([qf, sf('loss'), final, rapier], sides)).toEqual([]);
  });

  it('keeps her in while a bout of hers is still to fight (the bronze)', () => {
    const bronze = longswordBracket('BR', '13:30', { blueSideId: 'reg-anna-ls' });
    expect(check([qf, sf('loss'), bronze, final, rapier], sides).map((l) => l.time)).toEqual([
      '13:00',
    ]);
  });

  it('keeps her in on a win, whatever the score said (a forfeit wins on fewer points)', () => {
    expect(check([qf, sf('win'), final, rapier], sides)).toHaveLength(1);
  });
});
