/**
 * Rule 8's blocks on the person page's rule (call 19, rulings 1131 and 1139). Three verdicts move,
 * each pinned here: (b) a Pool reaches the end of the programme bar it overlaps; (c) a completed
 * bracket bout with no winner and no double-loss end keeps the person in; (d) a voided bout leaves
 * a Pool, Swiss or bracket span, and a person whose every bout of a block is voided is not in it,
 * unless a Pool seat keeps her there: then she is in the Pool with no span. The ids stay rule 8's own, and the Workshop board's card keeps its "elimination" tag.
 *
 * Longsword, on 2026-10-03: Pool A 10:00–10:20 (Léa v Paul, Paul v Marc; Léa holds a seat), the
 * Swiss phase from 10:00, the bracket from 14:00 (Ann v Bob, then Paul v Dan at 14:30, the bronze
 * at 16:00, the Final at 17:00). Every bout is ten minutes.
 */
import { describe, expect, it } from 'vitest';
import { poolBarKey } from '@myclash/schedule-core';
import type { AssignmentBoardPool } from './assignment-board.service';
import { groupIdOf, spanIdOf } from './block-commitments';
import {
  at,
  bars,
  bout,
  bracketUnit,
  inputs,
  judge,
  ms,
  poolA,
  roundBars,
  seat,
  spanOf,
  spans,
  swissUnit,
  unit,
  type Bout,
} from './block-commitments.fixtures';
import { boutTarget, buildCommitments, unitTarget } from './event-commitments';
import { instructorBusy } from './instructor-busy';

describe('(b) a Pool reaches the end of the programme bar it overlaps', () => {
  it('holds every Fighter of Pool A until the bar ends at 12:00, not at its last bout', () => {
    const units = [poolA()];
    const under = { poolBars: bars(['09:30', '12:00']) };
    expect(spanOf('paul', units, under)?.window).toEqual({
      startMs: ms('10:00'),
      endMs: ms('12:00'),
    });
    // Léa holds the seat: she too, for the bar's length.
    expect(spanOf('lea', units, under)?.window?.endMs).toBe(ms('12:00'));
  });

  it('leaves a Pool alone under a bar it does not overlap, or a bar of another Tournament', () => {
    const units = [poolA()];
    expect(spanOf('paul', units, { poolBars: bars(['13:00', '15:00']) })?.window?.endMs).toBe(
      ms('10:20'),
    );
    const sabre = new Map([
      [poolBarKey('t-sabre', 1), [{ startMs: ms('09:00'), endMs: ms('12:00') }]],
    ]);
    expect(spanOf('paul', units, { poolBars: sabre })?.window?.endMs).toBe(ms('10:20'));
  });

  it("a round 1 Pool that overruns to 13:35 does not stretch to round 2's bar (0314)", () => {
    // Round 1's bar runs 09:00 to 12:00, round 2's 13:30 to 16:00. Pool A's last bout ends 13:35.
    const units = [poolA([bout('a3', '13:25', 'reg-lea', 'reg-marc')])];
    const poolBars = new Map([...bars(['09:00', '12:00']), ...roundBars(2, ['13:30', '16:00'])]);
    expect(spanOf('paul', units, { poolBars })?.window?.endMs).toBe(ms('13:35'));
  });

  it("a round 2 Pool ends with round 2's bar, never round 1's", () => {
    const units = [{ ...poolA(), poolRound: 2 }];
    const poolBars = new Map([...bars(['09:30', '18:00']), ...roundBars(2, ['09:30', '12:00'])]);
    expect(spanOf('paul', units, { poolBars })?.window?.endMs).toBe(ms('12:00'));
  });

  it('stretches the Pool span only: a Pool crew keeps the hull of its bouts', () => {
    const units = [poolA()];
    const duty = buildCommitments(
      inputs(units, {
        poolBars: bars(['09:30', '12:00']),
        assignments: [
          { id: 'r1', person_id: 'zoe', pool_id: 'pool-a', match_id: null, role: 'decl' },
        ],
      }),
    ).find((c) => c.kind === 'referee');
    expect(duty?.window).toEqual({ startMs: ms('10:00'), endMs: ms('10:20') });
    expect(unitTarget(units[0]!, 'decl', inputs(units).clock).window?.endMs).toBe(ms('10:20'));
  });

  it('makes refereeing at 11:00 elsewhere a Pool-running warning for Paul, never Impossible', () => {
    const units = [
      poolA(),
      unit({ id: 'pool-z', matches: [bout('z1', '11:00', 'reg-x', 'reg-y')] }),
    ];
    const verdict = judge(
      'paul',
      unitTarget(units[1]!, 'decl', inputs(units).clock),
      buildCommitments(inputs(units, { poolBars: bars(['09:30', '12:00']) })),
    );
    expect(verdict.level).toBe('discouraged');
    expect(verdict.reasons.map((r) => [r.code, r.against?.id])).toEqual([
      ['own_pool_span', 'pool-a'],
    ]);
  });
});

describe('(c) a completed bracket bout with no winner is a draw', () => {
  const first = bracketUnit(bout('r1', '14:00', 'reg-ann', 'reg-bob'));
  const final = bracketUnit(bout('f', '17:00', null, null), 'finals');
  const quarter = (over: Partial<Bout>) =>
    bracketUnit(bout('qf', '14:30', 'reg-paul', 'reg-dan', { status: 'completed', ...over }));

  it('keeps Paul in the bracket, to the end of the Final', () => {
    const drawn = quarter({ winnerRegistrationId: null, winnerTeamId: null, endReason: null });
    expect(spanOf('paul', [first, drawn, final])?.window).toEqual({
      startMs: ms('14:00'),
      endMs: ms('17:10'),
    });
  });

  it('puts him out at a double loss, and at a bout his side lost', () => {
    const double = quarter({ winnerRegistrationId: null, endReason: 'max_doubles' });
    expect(spanOf('paul', [first, double, final])?.window?.endMs).toBe(ms('14:40'));
    const lost = quarter({ winnerRegistrationId: 'reg-dan', endReason: null });
    expect(spanOf('paul', [first, lost, final])?.window?.endMs).toBe(ms('14:40'));
    // Dan won it: still in.
    expect(spanOf('dan', [first, lost, final])?.window?.endMs).toBe(ms('17:10'));
  });

  it("keeps a team's members in after their team's draw, Reserve included", () => {
    const teams = new Map([
      ['team-lyon', ['anna', 'chloe']],
      ['team-paris', ['dan']],
    ]);
    const drawn = bracketUnit(
      bout('qf', '14:30', null, null, {
        redTeamId: 'team-lyon',
        blueTeamId: 'team-paris',
        status: 'completed',
        winnerRegistrationId: null,
        winnerTeamId: null,
        endReason: null,
      }),
    );
    const under = { personIdsByTeam: teams };
    expect(spanOf('chloe', [first, drawn, final], under)?.window?.endMs).toBe(ms('17:10'));
    expect(spanOf('dan', [first, drawn, final], under)?.window?.endMs).toBe(ms('17:10'));
  });
});

describe('(d) a voided bout is no bout', () => {
  it('leaves a Pool span: a voided bout at 11:00 does not hold the Pool to 11:10', () => {
    const units = [poolA([bout('a3', '11:00', 'reg-lea', 'reg-marc', { status: 'voided' })])];
    expect(spanOf('marc', units)?.window).toEqual({ startMs: ms('10:00'), endMs: ms('10:20') });
  });

  it('leaves a bracket span: a voided Final does not hold Paul to 17:10', () => {
    const units = [
      bracketUnit(bout('r1', '14:00', 'reg-ann', 'reg-bob')),
      bracketUnit(bout('qf', '14:30', 'reg-paul', 'reg-dan')),
      bracketUnit(bout('b', '16:00', null, null), 'finals'),
      bracketUnit(bout('f', '17:00', null, null, { status: 'voided' }), 'finals'),
    ];
    expect(spanOf('paul', units)?.window).toEqual({ startMs: ms('14:00'), endMs: ms('16:10') });
  });

  it('leaves a Swiss span: a voided bout of round 4 does not hold the phase to 13:10', () => {
    const units = [
      swissUnit('s3', '3', [bout('s1', '10:00', 'reg-ann', 'reg-bob')], ['reg-ann', 'reg-bob']),
      swissUnit(
        's4',
        '4',
        [bout('s9', '13:00', 'reg-ann', 'reg-cat', { status: 'voided' })],
        ['reg-ann', 'reg-cat'],
      ),
    ];
    expect(spanOf('ann', units)?.window).toEqual({ startMs: ms('10:00'), endMs: ms('10:10') });
  });

  it('puts nobody in a block whose only bout of theirs is voided: bracket and Swiss', () => {
    const bracket = [
      bracketUnit(bout('r1', '14:00', 'reg-ann', 'reg-bob', { status: 'voided' })),
      bracketUnit(bout('qf', '14:30', 'reg-paul', 'reg-dan')),
    ];
    expect(spanOf('ann', bracket)).toBeUndefined();
    expect(spanOf('paul', bracket)?.groupId).toBe('elim:t-ls');
    // Cat is a member of round 4 (its competitors), by her voided bout only.
    const swiss = [
      swissUnit('s3', '3', [bout('s1', '10:00', 'reg-ann', 'reg-bob')], ['reg-ann', 'reg-bob']),
      swissUnit(
        's4',
        '4',
        [
          bout('s9', '13:00', 'reg-ann', 'reg-cat', { status: 'voided' }),
          bout('s8', '13:00', 'reg-bob', 'reg-dan'),
        ],
        ['reg-ann', 'reg-cat', 'reg-bob', 'reg-dan'],
      ),
    ];
    expect(spanOf('cat', swiss)).toBeUndefined();
    expect(
      spans(swiss)
        .map((c) => c.personId)
        .sort(),
    ).toEqual(['ann', 'bob', 'dan']);
  });

  it('keeps a seat whose every bout is voided in its Pool with no span: own_pool, never the span', () => {
    const voided = unit({
      id: 'pool-a',
      name: 'A',
      members: [seat('reg-lea', 'lea', 'individual')],
      matches: [
        bout('a1', '10:00', 'reg-lea', 'reg-paul', { status: 'voided' }),
        bout('a2', '10:10', 'reg-paul', 'reg-marc'),
      ],
    });
    const under = { poolBars: bars(['09:30', '12:00']) };
    expect(spanOf('lea', [voided], under)).toMatchObject({ groupId: 'pool-a', window: null });
    const elsewhere = unit({ id: 'pool-z', matches: [bout('z1', '11:00', 'reg-x', 'reg-y')] });
    const all = inputs([voided, elsewhere], under);
    const verdictOn = (u: AssignmentBoardPool) =>
      judge('lea', unitTarget(u, 'decl', all.clock), buildCommitments(all)).reasons.map(
        (r) => r.code,
      );
    expect([verdictOn(voided), verdictOn(elsewhere)]).toEqual([['own_pool'], []]);
    // A seat with no bout drawn yet keeps the Pool's span, as before; Paul keeps his.
    const undrawn = { ...voided, matches: voided.matches.slice(1) };
    expect(spanOf('lea', [undrawn], under)?.window?.endMs).toBe(ms('12:00'));
    expect(spanOf('paul', [voided], under)?.window?.endMs).toBe(ms('12:00'));
  });

  it('keeps a voided bout a fight of its own (named, not changed)', () => {
    const units = [poolA([bout('a3', '11:00', 'reg-lea', 'reg-marc', { status: 'voided' })])];
    const fights = buildCommitments(inputs(units)).filter(
      (c) => c.kind === 'fight' && c.matchId === 'a3',
    );
    expect(fights.map((c) => c.personId)).toEqual(['lea', 'marc']);
  });
});

describe("rule 8's own ids and its Pool rule do not move", () => {
  it('names a Pool by its id, a Swiss phase and a bracket by their Tournament', () => {
    const pool = poolA();
    const swiss = swissUnit('s3', '3', [bout('s1', '10:00', 'reg-ann', 'reg-bob')], []);
    const final = bracketUnit(bout('f', '17:00', null, null), 'finals');
    expect([pool, swiss, final].map(spanIdOf)).toEqual(['pool-a', 'swiss:t-ls', 'elim:t-ls']);
    expect([pool, swiss, final].map(groupIdOf)).toEqual(['pool-a', 'swiss:t-ls', null]);
    expect(
      spans([pool, swiss, final])
        .map((c) => c.groupId)
        .filter((id, i, all) => all.indexOf(id) === i),
    ).toEqual(['pool-a', 'swiss:t-ls']);
  });

  it('asks Léa to confirm refereeing her own Pool at another time (own_pool), under a bar too', () => {
    const pool = poolA();
    const { clock } = inputs([pool]);
    const target = boutTarget(pool, 'a2', 'decl', clock)!;
    for (const poolBars of [new Map(), bars(['09:30', '12:00'])]) {
      const verdict = judge('lea', target, buildCommitments(inputs([pool], { poolBars })));
      expect(verdict.reasons.map((r) => r.code)).toEqual(['own_pool']);
    }
  });

  it("refuses a team's Reserve on her team's bout and asks on its Pool; not a stranger (spec 50)", () => {
    const teams = new Map([
      ['team-lyon', ['anna', 'chloe']],
      ['team-paris', ['dan']],
    ]);
    const teamPool = unit({
      id: 'pool-t',
      members: [seat('team-lyon', null, 'team'), seat('team-paris', null, 'team')],
      matches: [
        bout('t1', '10:00', null, null, { redTeamId: 'team-lyon', blueTeamId: 'team-paris' }),
      ],
    });
    const all = inputs([teamPool], { personIdsByTeam: teams, poolBars: bars(['09:30', '12:00']) });
    const commitments = buildCommitments(all);
    const onBout = boutTarget(teamPool, 't1', 'decl', all.clock)!;
    const onPool = unitTarget(teamPool, 'decl', all.clock);
    expect(judge('chloe', onBout, commitments).level).toBe('impossible');
    expect(judge('chloe', onBout, commitments).reasons.map((r) => r.code)).toContain('own_match');
    expect(judge('chloe', onPool, commitments).reasons.map((r) => r.code)).toEqual(['own_pool']);
    expect(judge('zoe', onBout, commitments)).toEqual({ level: 'fine', reasons: [] });
  });
});

describe("the Workshop board's instructor card", () => {
  it('tags a bracket "elimination", with the span cut where the instructor went out', () => {
    const units = [
      bracketUnit(bout('r1', '14:00', 'reg-ann', 'reg-bob')),
      bracketUnit(
        bout('qf', '14:30', 'reg-paul', 'reg-dan', {
          status: 'completed',
          winnerRegistrationId: 'reg-dan',
          endReason: null,
        }),
      ),
      bracketUnit(bout('f', '17:00', null, null), 'finals'),
    ];
    const busy = instructorBusy(buildCommitments(inputs(units)), new Set(['paul']));
    expect(busy).toEqual([
      {
        personId: 'paul',
        kind: 'fight',
        block: 'elimination',
        label: 'Longsword',
        startsAt: at('14:00'),
        endsAt: at('14:40'),
      },
    ]);
  });
});
