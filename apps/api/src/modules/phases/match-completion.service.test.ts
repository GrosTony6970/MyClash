import { describe, it, expect, vi } from 'vitest';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { mockSupabase, scopedTo, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { MatchCompletionService } from './match-completion.service';
import { rulesOf, withStampedRules } from './match-rules.fixtures';

/**
 * Behavioural tests for the single owner of "a match just completed".
 *
 * These exist because the side effects were previously owned by call sites and
 * went missing twice, silently: first bracket advancement (so a bracket scored
 * on the pad never advanced), then the pool auto-populate sitting on the very
 * next line (so scoring the last pool match left the bracket empty).
 *
 * Asserted on BEHAVIOUR, not on source text. A text guard was tried and proved
 * vacuous — `populateBracket` still appeared in the docstring and in the private
 * method's own name long after the actual call had been deleted.
 */

/**
 * The one read `onMatchCompleted` makes: the completed match, with its phase
 * embedded.
 *
 * A second match is always seeded, in a different tournament. Without it the
 * read's `.eq('id', matchId)` decides nothing — one row answers the same
 * whether the query scopes itself or not — and an unscoped lookup here picks
 * whichever match the database hands back first, then seeds THAT tournament's
 * bracket.
 */
const OTHER_MATCH = {
  id: 'm2',
  phases: { type: 'pool', tournament_id: 't-elsewhere' },
};

function supabaseFor(phase: { type: string; tournament_id: string }) {
  return mockSupabase(
    ...withStampedRules({ matches: { rows: [{ id: 'm1', phases: phase }, OTHER_MATCH] } }),
  );
}

/** The freeze is non-optional now, so every construction has to supply it. */
const openEvent = () => ({
  assertResultMutationAllowed: vi.fn().mockResolvedValue(undefined),
  rejectPendingEditsForMatch: vi.fn().mockResolvedValue(CLOSED),
  tellClosedByReset: vi.fn().mockResolvedValue(undefined),
});
/** What the guard says it closed: the telling must be handed exactly this. */
const CLOSED = [{ id: 'request-of-the-final' }];

const POOL = { type: 'pool', tournament_id: 't1' };
const BRACKET = { type: 'single_elim', tournament_id: 't1' };

describe('MatchCompletionService.onMatchCompleted', () => {
  it('advances the bracket', async () => {
    const bracketAdvance = { onMatchCompleted: vi.fn().mockResolvedValue(false) };
    const phases = { populateBracket: vi.fn().mockResolvedValue({ moved: false }) };

    await new MatchCompletionService(
      supabaseFor(BRACKET) as never,
      openEvent() as never,
      bracketAdvance as never,
      phases as never,
    ).onMatchCompleted('m1');

    expect(bracketAdvance.onMatchCompleted).toHaveBeenCalledWith('m1');
  });

  /** The regression: a completed POOL match must try to seed the bracket. */
  it('attempts the pool auto-populate after a pool match', async () => {
    const bracketAdvance = { onMatchCompleted: vi.fn().mockResolvedValue(false) };
    const phases = { populateBracket: vi.fn().mockResolvedValue({ moved: false }) };

    await new MatchCompletionService(
      supabaseFor(POOL) as never,
      openEvent() as never,
      bracketAdvance as never,
      phases as never,
    ).onMatchCompleted('m1');

    // silentIfGateNotMet: populate itself decides whether the pools are done.
    expect(phases.populateBracket).toHaveBeenCalledWith('t1', {}, 'system', {
      silentIfGateNotMet: true,
      seats: 'keep-seated',
    });
  });

  it('does not auto-populate after a bracket match', async () => {
    const bracketAdvance = { onMatchCompleted: vi.fn().mockResolvedValue(false) };
    const phases = { populateBracket: vi.fn().mockResolvedValue({ moved: false }) };

    await new MatchCompletionService(
      supabaseFor(BRACKET) as never,
      openEvent() as never,
      bracketAdvance as never,
      phases as never,
    ).onMatchCompleted('m1');

    expect(phases.populateBracket).not.toHaveBeenCalled();
  });

  /**
   * A side effect must never fail the write that triggered it — an exchange, a
   * clock action, a status change. Both halves are independently guarded, so a
   * throwing advance still lets the populate run.
   */
  it('never throws, and a failing advance still lets the populate run', async () => {
    const bracketAdvance = { onMatchCompleted: vi.fn().mockRejectedValue(new Error('boom')) };
    const phases = { populateBracket: vi.fn().mockRejectedValue(new Error('nope')) };

    await expect(
      new MatchCompletionService(
        supabaseFor(POOL) as never,
        openEvent() as never,
        bracketAdvance as never,
        phases as never,
      ).onMatchCompleted('m1'),
    ).resolves.toBe(false);

    expect(bracketAdvance.onMatchCompleted).toHaveBeenCalled();
    expect(phases.populateBracket).toHaveBeenCalled();
  });

  it('is inert when its optional dependencies are not wired', async () => {
    await expect(
      new MatchCompletionService(supabaseFor(POOL) as never, openEvent() as never).onMatchCompleted(
        'm1',
      ),
    ).resolves.toBe(false);
  });

  // Ruling 1214: each step's own answer, so a repeat that finds the rest done is false.
  it.each(['the bracket', 'the populate', 'the Swiss phase', 'the Tournament', 'nothing'])(
    'answers whether it moved something: %s moved',
    async (mover) => {
      const step = (name: string) => vi.fn().mockResolvedValue(mover === name);
      const service = new MatchCompletionService(
        supabaseFor(POOL) as never,
        openEvent() as never,
        { onMatchCompleted: step('the bracket') } as never,
        {
          populateBracket: vi.fn().mockResolvedValue({ moved: mover === 'the populate' }),
        } as never,
        { onMatchCompleted: step('the Swiss phase') } as never,
        { settleAfterBout: step('the Tournament') } as never,
      );

      await expect(service.onMatchCompleted('m1')).resolves.toBe(mover !== 'nothing');
    },
  );

  // Ruling 892: the bout that ends a bracket completes its Tournament. Asked of THIS bout's
  // Tournament (the seeded second bout is in another one), and after the advance, which is what
  // makes a grand-final reset that the result asks for.
  it("asks this bout's Tournament to complete, after the bracket advanced", async () => {
    const order: string[] = [];
    const bracketAdvance = {
      onMatchCompleted: vi.fn(async () => void order.push('advance')),
    };
    const completion = {
      settleAfterBout: vi.fn(async () => (order.push('complete'), true)),
    };

    await new MatchCompletionService(
      supabaseFor(BRACKET) as never,
      openEvent() as never,
      bracketAdvance as never,
      undefined,
      undefined,
      completion as never,
    ).onMatchCompleted('m1');

    expect(completion.settleAfterBout).toHaveBeenCalledWith('t1');
    expect(order).toEqual(['advance', 'complete']);
  });

  it('never throws when the completion fails', async () => {
    const completion = {
      settleAfterBout: vi.fn().mockRejectedValue(new Error('down')),
    };
    await expect(
      new MatchCompletionService(
        supabaseFor(BRACKET) as never,
        openEvent() as never,
        undefined,
        undefined,
        undefined,
        completion as never,
      ).onMatchCompleted('m1'),
    ).resolves.toBe(false);
    expect(completion.settleAfterBout).toHaveBeenCalled();
  });
});

// ── onMatchUncompleted ────────────────────────────────────────────────────────

type Row = Record<string, unknown>;

/**
 * A four-slot single elim: R1P1 and R1P2 feed the final at R2P1.
 *
 * `foughtFinal` decides whether the bout the un-completion would invalidate has
 * already been played, which is the only question the three outcomes turn on.
 */
function bracketFixture(foughtFinal: boolean) {
  const slot = (
    id: string,
    round: number,
    position: number,
    a: string | null,
    b: string | null,
  ): Row => ({
    id,
    phase_id: 'phase-1',
    round,
    position,
    source_a_ref: a,
    source_b_ref: b,
    source_b_type: a ? 'winner_of' : 'seed',
    registration_a_id: null,
    registration_b_id: null,
  });
  const match = (id: string, slotId: string, played: boolean): Row => ({
    id,
    bracket_slot_id: slotId,
    status: played ? 'completed' : 'scheduled',
    started_at: played ? '2026-08-12T10:00:00.000Z' : null,
    locked_at: null,
    match_number_label: id,
    winner_registration_id: played ? 'reg-a' : null,
    red_registration_id: 'reg-a',
    blue_registration_id: 'reg-c',
  });
  return {
    slots: [
      slot('slot-r1p1', 1, 1, null, null),
      slot('slot-r1p2', 1, 2, null, null),
      slot('slot-final', 2, 1, 'winner of R1P1', 'winner of R1P2'),
    ],
    matches: [
      match('match-r1p1', 'slot-r1p1', true),
      match('match-final', 'slot-final', foughtFinal),
    ],
  };
}

/**
 * The whole cascade's Supabase surface, on the shared double.
 *
 * `onMatchUncompleted` does very little itself. It hands off to
 * `dependentClosure`, `revertMatchToUnplayed`, `readActiveForfeits` and
 * `voidForfeitRecords` — and `dependentClosure` reaches `bracket-downstream`
 * transitively, which is a fifth module and the one that reads `phases`.
 *
 * The private double this replaced seeded five tables. Four more — `exchanges`,
 * `match_penalties`, `match_events` and `vw_tournament_query_matches` — were
 * queried and fell through to `[]` in silence, so any test that turned on one of
 * them was exercising an empty result nobody chose. The shared double throws on
 * a table nobody declared, which is how this list became the real surface rather
 * than the surface somebody remembered.
 */
function uncompleteSupabase(fixture: {
  slots: Row[];
  matches: Row[];
  match_forfeits?: Row[];
  registrations?: Row[];
  exchanges?: Row[];
  match_penalties?: Row[];
  match_events?: Row[];
}) {
  return mockSupabase(
    ...withStampedRules({
      bracket_slots: { rows: fixture.slots },
      // A bout that is reverted takes the ruleset of its Tournament: the read needs one.
      matches: {
        rows: fixture.matches.map((row) => ({
          phases: {
            tournament_id: 't1',
            tournaments: { ruleset_code: 'Generic_PointsCap', ruleset_version: '1' },
          },
          ...row,
        })),
      },
      vw_tournament_query_matches: { rows: fixture.matches },
      phases: { rows: [{ id: 'phase-1', type: 'single_elim', config_json: { bracketSize: 4 } }] },
      match_forfeits: { rows: fixture.match_forfeits ?? [] },
      registrations: { rows: fixture.registrations ?? [] },
      exchanges: { rows: fixture.exchanges ?? [] },
      match_score_corrections: { rows: [] },
      match_penalties: { rows: fixture.match_penalties ?? [] },
      match_protests: { rows: [] },
      match_lineups: { rows: [] },
      match_events: { rows: fixture.match_events ?? [] },
    }),
  );
}

const ORGANISER = { userId: 'organiser-1', canDiscardDependentResults: true };

describe('MatchCompletionService.onMatchUncompleted', () => {
  // Ruling 892: a bout reopened in a completed Tournament runs it again (the service checks that
  // the Event is not over), after every step of the reopen held.
  it('asks its Tournament to run again, once the reopen has done its work', async () => {
    const order: string[] = [];
    const bracketAdvance = {
      clearDownstreamOf: vi.fn(async () => void order.push('clear')),
    };
    const completion = {
      reopenForBoutUndone: vi.fn(async () => void order.push('reopen')),
    };

    await new MatchCompletionService(
      uncompleteSupabase(bracketFixture(false)) as never,
      openEvent() as never,
      bracketAdvance as never,
      undefined,
      undefined,
      completion as never,
    ).onMatchUncompleted('match-r1p1');

    expect(completion.reopenForBoutUndone).toHaveBeenCalledWith('t1');
    expect(order).toEqual(['clear', 'reopen']);
  });

  it('clears what the match fed when no later bout has been fought', async () => {
    const supabase = uncompleteSupabase(bracketFixture(false));
    const bracketAdvance = { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) };

    await new MatchCompletionService(
      supabase as never,
      openEvent() as never,
      bracketAdvance as never,
    ).onMatchUncompleted('match-r1p1');

    expect(bracketAdvance.clearDownstreamOf).toHaveBeenCalledWith('match-r1p1');
    // Nothing was reverted: no exchange void, no reset_match event.
    expect(supabase.writes.some((w) => w.table === 'exchanges')).toBe(false);
    expect(supabase.writes.some((w) => w.table === 'match_events')).toBe(false);
  });

  it('takes the fighters off the dependent row, which the slot clear does not touch', async () => {
    const supabase = uncompleteSupabase(bracketFixture(false));

    await new MatchCompletionService(
      supabase as never,
      openEvent() as never,
      { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
    ).onMatchUncompleted('match-r1p1');

    // Until a re-completion happens the final would otherwise keep naming a
    // pair that has not earned it — and the pad validates nothing against the
    // slot before starting a bout.
    //
    // Asserted WITH the row it was scoped to. The old shape recorded only the
    // table, so clearing the wrong bout satisfied it — and the whole cascade is
    // about which bout gets touched.
    const cleared = writesTo(supabase, 'matches').find(
      (write) => (write.row as Row)['red_registration_id'] === null,
    );
    expect(cleared?.row).toEqual({
      red_registration_id: null,
      red_team_id: null,
      blue_registration_id: null,
      blue_team_id: null,
    });
    expect(scopedTo(cleared, 'id')).toBe('match-final');
  });

  it('refuses, naming the count, when a later bout has been fought', async () => {
    const supabase = uncompleteSupabase(bracketFixture(true));

    await expect(
      new MatchCompletionService(
        supabase as never,
        openEvent() as never,
        { clearDownstreamOf: vi.fn() } as never,
      ).onMatchUncompleted('match-r1p1'),
    ).rejects.toThrow(ConflictException);

    // Refused before anything was written.
    expect(supabase.writes).toEqual([]);
  });

  it('refuses an acknowledged discard from an actor who may not discard', async () => {
    const supabase = uncompleteSupabase(bracketFixture(true));

    await expect(
      new MatchCompletionService(
        supabase as never,
        openEvent() as never,
        { clearDownstreamOf: vi.fn() } as never,
      ).onMatchUncompleted('match-r1p1', {
        discardDependents: true,
        // A pad staff token: no userId, no discard capability.
        actor: { staffAccountId: 'staff-1' },
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(supabase.writes).toEqual([]);
  });

  /** A reset Match starts at zero protests (the protest counter's design, call 3), nobody on. */
  it.each(['match_protests', 'match_lineups'])('a reset voids the live %s', async (table) => {
    const supabase = uncompleteSupabase(bracketFixture(true));

    await new MatchCompletionService(
      supabase as never,
      openEvent() as never,
      { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
    ).onMatchUncompleted('match-r1p1', { discardDependents: true, actor: ORGANISER });

    // `revertMatchToUnplayed` voids them for each bout it puts back, as it voids its hits.
    const reverted = writesTo(supabase, 'exchanges').map((w) => scopedTo(w, 'match_id'));
    expect(reverted.length).toBeGreaterThan(0);
    const voided = writesTo(supabase, table);
    expect(voided.map((w) => scopedTo(w, 'match_id'))).toEqual(reverted);
    for (const write of voided) {
      expect(write.row).toEqual({ voided: true, voided_reason: expect.any(String) });
      expect(scopedTo(write, 'voided')).toBe(false);
    }
  });

  it('reverts the fought dependent when an organiser accepts the loss', async () => {
    const supabase = uncompleteSupabase(bracketFixture(true));
    const bracketAdvance = { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) };
    const stamp = supabase.rpc.getMockImplementation()!;
    const putBackAtStamp: number[] = [];
    supabase.rpc.mockImplementation((name, args) => {
      putBackAtStamp.push(
        writesTo(supabase, 'matches').filter((w) => (w.row as Row)['status'] === 'scheduled')
          .length,
      );
      return stamp(name, args);
    });

    await new MatchCompletionService(
      supabase as never,
      openEvent() as never,
      bracketAdvance as never,
    ).onMatchUncompleted('match-r1p1', { discardDependents: true, actor: ORGANISER });

    // The bout goes back to unplayed…
    expect(
      supabase.writes.some((w) => w.table === 'exchanges' && (w.row as Row)['voided'] === true),
    ).toBe(true);
    expect(
      supabase.writes.some(
        (w) => w.table === 'matches' && (w.row as Row)['status'] === 'scheduled',
      ),
    ).toBe(true);
    // …under its Tournament's ruleset of now: a bout not started takes it
    // (operator, 2026-10-11), and a re-pin may have passed since it was fought.
    const putBack = supabase.writes.find(
      (w) => w.table === 'matches' && (w.row as Row)['status'] === 'scheduled',
    )?.row;
    expect(putBack).toMatchObject({ match_rules_id: rulesOf('t1'), earlier_rules_ids: [] });
    // The copy holds the pair; the bout's row carries none of its own.
    expect(putBack).not.toHaveProperty('ruleset_code');
    expect(putBack).not.toHaveProperty('ruleset_version');
    expect(putBack).not.toHaveProperty('ruleset_content_hash');
    // …and asked again once the walk wrote it: a change of the rules between the read and the
    // write left it on the older copy (R3).
    expect(putBackAtStamp).toEqual([0, 1]);
    expect(supabase.rpc.mock.calls).toEqual([
      ['stamp_match_rules', { p_tournament_id: 't1' }],
      ['stamp_match_rules', { p_tournament_id: 't1' }],
    ]);
    // …with the event that returns its clock to idle, without which the pad
    // could not start the replay.
    expect(
      supabase.writes.some(
        (w) => w.table === 'match_events' && (w.row as Row)['type'] === 'reset_match',
      ),
    ).toBe(true);
    // …and the sides IT fed are cleared too, not just the root's. One level is
    // not enough: the stale-side bug just moves a round along.
    expect(bracketAdvance.clearDownstreamOf).toHaveBeenCalledWith('match-r1p1');
    expect(bracketAdvance.clearDownstreamOf).toHaveBeenCalledWith('match-final');
  });

  /**
   * The freeze must reach this path. It is checked ONCE on the root — it is a
   * per-event question and it throws, so asking inside the revert loop would
   * abort a half-applied cascade with no transaction to undo it.
   */
  it('lets the frozen-results refusal through instead of swallowing it', async () => {
    const supabase = uncompleteSupabase(bracketFixture(false));
    const frozen = {
      assertResultMutationAllowed: vi
        .fn()
        .mockRejectedValue(new ConflictException('Event results are frozen')),
    };

    await expect(
      new MatchCompletionService(
        supabase as never,
        frozen as never,
        { clearDownstreamOf: vi.fn() } as never,
      ).onMatchUncompleted('match-r1p1'),
    ).rejects.toThrow(ConflictException);

    expect(supabase.writes).toEqual([]);
  });

  /**
   * A forfeit record whose whole effect was its own bout: a person wrote it, it
   * stores no outcome on its Fighter, and they are in.
   */
  const matchOnlyForfeit = (over: Row = {}) => ({
    match_forfeits: [
      {
        id: 'forfeit-1',
        match_id: 'match-r1p1',
        forfeiting_registration_id: 'reg-a',
        replaced_at: null,
        parent_forfeit_id: null,
        auto_created: false,
        voided_at: null,
        ...over,
      },
    ],
    registrations: [{ id: 'reg-a', status: 'checked_in' }],
  });

  it('voids the bout’s forfeit, and writes nothing but that', async () => {
    // The F keys on `voided_at IS NULL` in pool standings, Swiss standings and
    // the HEMA export — and `match_forfeits_one_active_per_match` means the
    // replayed bout cannot be re-forfeited while the stale record stands.
    const supabase = uncompleteSupabase({ ...bracketFixture(false), ...matchOnlyForfeit() });

    await new MatchCompletionService(
      supabase as never,
      openEvent() as never,
      { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
    ).onMatchUncompleted('match-r1p1', { actor: { userId: 'organiser-1' } });

    const voided = supabase.writes.filter((w) => w.table === 'match_forfeits');
    expect(voided).toHaveLength(1);
    expect(voided[0]?.row).toMatchObject({ voided_by_user_id: 'organiser-1' });
    expect((voided[0]?.row as Row)['voided_at']).toEqual(expect.any(String));

    // THE UN-DQ GUARD. Reopen on the pad reaches this same owner, so a
    // registration write here is a disqualification reversed by a clock button.
    // On the path that passes, the record holds nobody out — there is nothing to undo.
    expect(supabase.writes.some((w) => w.table === 'registrations')).toBe(false);
  });

  it('voids the forfeit LAST, after the bout has been put back', async () => {
    // Crash before it and the state is exactly today's: F standing, row still
    // completed, and `MatchesService.uncomplete` still sees `completed` so a
    // re-run converges. Crash after voiding first and the standings show a win
    // for a bout nobody fought, with no record explaining it.
    const supabase = uncompleteSupabase({ ...bracketFixture(true), ...matchOnlyForfeit() });

    await new MatchCompletionService(
      supabase as never,
      openEvent() as never,
      { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
    ).onMatchUncompleted('match-r1p1', { discardDependents: true, actor: ORGANISER });

    const tables = supabase.writes.map((w) => w.table);
    expect(tables.indexOf('match_forfeits')).toBeGreaterThan(tables.lastIndexOf('matches'));
  });

  it('refuses a record a person wrote while its fighter is out of the tournament', async () => {
    // It may be what holds them out with no outcome of its own: "disqualify after
    // N" counts it, a black card forfeit's card is its cause. Voided here, where
    // nothing settles, the status would stand on a record that is gone.
    const supabase = uncompleteSupabase({
      ...bracketFixture(false),
      ...matchOnlyForfeit(),
      registrations: [{ id: 'reg-a', status: 'disqualified' }],
    });

    await expect(
      new MatchCompletionService(
        supabase as never,
        openEvent() as never,
        { clearDownstreamOf: vi.fn() } as never,
      ).onMatchUncompleted('match-r1p1', { actor: ORGANISER }),
    ).rejects.toThrow(ConflictException);

    expect(supabase.writes).toEqual([]);
  });

  // The record put its Fighter out itself (0240): voided here, where nothing settles, the Fighter
  // would stay out with no cause on record, whatever their status reads now.
  it.each([
    ['withdrew', 'withdrawn'],
    ['disqualified', 'disqualified'],
  ])(
    'refuses a record that %s its Fighter, even when the status still reads as it captured',
    async (_did, outcome) => {
      const supabase = uncompleteSupabase({
        ...bracketFixture(false),
        ...matchOnlyForfeit({ fighter_outcome: outcome }),
        registrations: [{ id: 'reg-a', status: outcome }],
      });

      await expect(
        new MatchCompletionService(
          supabase as never,
          openEvent() as never,
          { clearDownstreamOf: vi.fn() } as never,
        ).onMatchUncompleted('match-r1p1', { actor: ORGANISER }),
      ).rejects.toMatchObject({ response: { code: 'forfeit_withdrew_fighter' } });
      expect(supabase.writes).toEqual([]);
      // The double answers every column whatever the read names: the outcome must be asked for.
      expect(selectsFor(supabase.from, 'match_forfeits')[0]).toContain('fighter_outcome');
    },
  );

  it('refuses while the record still carries live children', async () => {
    // A withdrawal auto-forfeited the fighter's remaining pool bouts. Undoing
    // the trigger here would put this bout back while those stayed forfeited.
    const forfeit = matchOnlyForfeit();
    const supabase = uncompleteSupabase({
      ...bracketFixture(false),
      ...forfeit,
      match_forfeits: [
        ...forfeit.match_forfeits,
        {
          id: 'forfeit-child',
          match_id: 'pool-later',
          forfeiting_registration_id: 'reg-a',
          replaced_at: null,
          parent_forfeit_id: 'forfeit-1',
          auto_created: true,
          voided_at: null,
        },
      ],
    });

    await expect(
      new MatchCompletionService(
        supabase as never,
        openEvent() as never,
        { clearDownstreamOf: vi.fn() } as never,
      ).onMatchUncompleted('match-r1p1', { actor: ORGANISER }),
    ).rejects.toThrow(ConflictException);

    expect(supabase.writes).toEqual([]);
  });

  it('voids a bout forfeited because its fighter is out: the organiser puts it back', async () => {
    // The reconcile forfeited it because she is out; a Reset is the organiser's
    // put-back, which the reconcile then leaves alone for the rest of her spell
    // out (`voided_by_return` stays false).
    const supabase = uncompleteSupabase({
      ...bracketFixture(false),
      ...matchOnlyForfeit({ auto_created: true, parent_forfeit_id: null }),
      registrations: [{ id: 'reg-a', status: 'withdrawn' }],
    });

    await new MatchCompletionService(
      supabase as never,
      openEvent() as never,
      { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
    ).onMatchUncompleted('match-r1p1', { actor: ORGANISER });

    const voided = supabase.writes.filter((w) => w.table === 'match_forfeits');
    expect(voided).toHaveLength(1);
    expect(voided[0]?.row).not.toHaveProperty('voided_by_return');
    expect(selectsFor(supabase.from, 'match_forfeits')[0]).toContain('auto_created');
  });

  it('leaves a record a reserve closed: it refuses nothing, and is not voided (ruling 1215)', async () => {
    // The result undone is the reserve's. The record put its own Fighter out, which refuses a
    // live one; closed, it is the cause of that status and nothing of this bout.
    const supabase = uncompleteSupabase({
      ...bracketFixture(false),
      ...matchOnlyForfeit({
        replaced_at: '2026-10-01T10:00:00.000Z',
        fighter_outcome: 'disqualified',
      }),
      registrations: [{ id: 'reg-a', status: 'disqualified' }],
    });
    const service = new MatchCompletionService(
      supabase as never,
      { ...openEvent(), isEventOver: async () => false } as never,
      { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(service.previewUncompletion('match-r1p1', ORGANISER)).resolves.toMatchObject({
      forfeitsToVoid: 0,
      forfeitBlocked: false,
    });
    await service.onMatchUncompleted('match-r1p1', { actor: ORGANISER });

    expect(supabase.writes.filter((w) => w.table === 'match_forfeits')).toEqual([]);
    expect(supabase.writes.some((w) => w.table === 'bracket_slots')).toBe(false);
  });

  it('closes the pending exchange edits of every bout it REVERTED, and of no other', async () => {
    // A request names an EXCHANGE, and the revert voids every exchange on the
    // bout. `void_exchange` then can never be approved and holds its unique
    // pending slot forever; `revert_void_exchange` still works, and would put a
    // hit back into a bout nobody has fought.
    const supabase = uncompleteSupabase(bracketFixture(true));
    const frozen = openEvent();

    await new MatchCompletionService(
      supabase as never,
      frozen as never,
      { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
    ).onMatchUncompleted('match-r1p1', { discardDependents: true, actor: ORGANISER });

    // Ruling 260: the root keeps its hits here (a clock reopen, a status
    // change), so its requests still wait. A reset voids them and closes its
    // own (`MatchesService.resetMatch`).
    expect(frozen.rejectPendingEditsForMatch.mock.calls).toEqual([
      [['match-final'], 'organiser-1'],
    ]);
  });

  it('a reopen that reverts no bout closes no request', async () => {
    const frozen = openEvent();

    await new MatchCompletionService(
      uncompleteSupabase(bracketFixture(false)) as never,
      frozen as never,
      { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
    ).onMatchUncompleted('match-r1p1', { actor: ORGANISER });

    expect(frozen.rejectPendingEditsForMatch.mock.calls).toEqual([]);
  });

  // The hits of the later bout are voided by then, and a retry finds no fought
  // bout left to revert: a close that waited for the fed sides never ran.
  it('closes a reverted bout before the fed sides are cleared, and tells when that clear fails', async () => {
    const frozen = openEvent();
    const bracketAdvance = {
      clearDownstreamOf: vi.fn().mockRejectedValue(new Error('the slots stayed filled')),
    };

    await expect(
      new MatchCompletionService(
        uncompleteSupabase(bracketFixture(true)) as never,
        frozen as never,
        bracketAdvance as never,
      ).onMatchUncompleted('match-r1p1', { discardDependents: true, actor: ORGANISER }),
    ).rejects.toThrow('the slots stayed filled');

    expect(frozen.rejectPendingEditsForMatch.mock.calls).toEqual([
      [['match-final'], 'organiser-1'],
    ]);
    expect(frozen.rejectPendingEditsForMatch.mock.invocationCallOrder[0]).toBeLessThan(
      bracketAdvance.clearDownstreamOf.mock.invocationCallOrder[0] ?? 0,
    );
    expect(frozen.tellClosedByReset.mock.calls).toEqual([[CLOSED]]);
  });

  it('tells who asked LAST: after the forfeit is voided and the Swiss round is open again', async () => {
    const supabase = uncompleteSupabase({ ...bracketFixture(true), ...matchOnlyForfeit() });
    const frozen = openEvent();
    const swiss = {
      assertUncompletable: vi.fn().mockResolvedValue(undefined),
      onMatchUncompleted: vi.fn().mockResolvedValue(undefined),
    };
    // What had been written when the telling ran.
    let forfeitWritesAtTelling = -1;
    frozen.tellClosedByReset.mockImplementation(() => {
      forfeitWritesAtTelling = supabase.writes.filter((w) => w.table === 'match_forfeits').length;
      return Promise.resolve();
    });

    await new MatchCompletionService(
      supabase as never,
      frozen as never,
      { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
      undefined,
      swiss as never,
    ).onMatchUncompleted('match-r1p1', { discardDependents: true, actor: ORGANISER });

    expect(frozen.tellClosedByReset.mock.calls).toEqual([[CLOSED]]);
    expect(forfeitWritesAtTelling).toBe(1);
    expect(swiss.onMatchUncompleted.mock.invocationCallOrder[0]).toBeLessThan(
      frozen.tellClosedByReset.mock.invocationCallOrder[0] ?? 0,
    );
  });

  // The close is saved by then, and a retry finds no later bout left to revert.
  it('a last step that fails still tells who asked: their requests are closed', async () => {
    const frozen = openEvent();
    const swiss = {
      assertUncompletable: vi.fn().mockResolvedValue(undefined),
      onMatchUncompleted: vi.fn().mockRejectedValue(new Error('the round stayed closed')),
    };

    await expect(
      new MatchCompletionService(
        uncompleteSupabase(bracketFixture(true)) as never,
        frozen as never,
        { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) } as never,
        undefined,
        swiss as never,
      ).onMatchUncompleted('match-r1p1', { discardDependents: true, actor: ORGANISER }),
    ).rejects.toThrow('the round stayed closed');

    expect(frozen.tellClosedByReset.mock.calls).toEqual([[CLOSED]]);
  });

  // Ruling 259: every undo is refused on an over Event, to a super admin too.
  // The preview asked the write's permission, which a super admin holds, and
  // would have offered him an undo the reset door then refuses.
  it.each([true, false])('the preview says frozen when the Event is over: %s', async (over) => {
    const frozen = { isEventOver: vi.fn().mockResolvedValue(over) };

    const preview = await new MatchCompletionService(
      uncompleteSupabase(bracketFixture(false)) as never,
      frozen as never,
      { clearDownstreamOf: vi.fn() } as never,
    ).previewUncompletion('match-r1p1', ORGANISER);

    expect(preview.frozen).toBe(over);
    expect(frozen.isEventOver).toHaveBeenCalledWith('match-r1p1');
  });

  it('no-ops for a pool match, which feeds no slot', async () => {
    const supabase = uncompleteSupabase({
      slots: [],
      matches: [{ id: 'pool-match', bracket_slot_id: null }],
    });
    const bracketAdvance = { clearDownstreamOf: vi.fn().mockResolvedValue(undefined) };

    await new MatchCompletionService(
      supabase as never,
      openEvent() as never,
      bracketAdvance as never,
    ).onMatchUncompleted('pool-match');

    expect(supabase.writes).toEqual([]);
  });
});

describe('MatchCompletionService.onBoutPutBack', () => {
  it('hands the bout to the Swiss round owner, with no un-completion of its own', async () => {
    // A take-back or a Fighter's return put the bout back by its own door (slice B-Swiss).
    const swissAdvance = { onBoutPutBack: vi.fn(async () => undefined) };
    const frozen = { assertResultMutationAllowed: vi.fn() };
    const supabase = mockSupabase({});
    await new MatchCompletionService(
      supabase as never,
      frozen as never,
      undefined,
      undefined,
      swissAdvance as never,
    ).onBoutPutBack('m1');
    expect(swissAdvance.onBoutPutBack).toHaveBeenCalledWith('m1');
    expect(frozen.assertResultMutationAllowed).not.toHaveBeenCalled();
    expect(supabase.writes).toEqual([]);
  });

  // S4: a bout put back (a forfeit taken back, a Fighter brought back) restarts an ended
  // Tournament, as a reopened bout does. Through settleAfterBout, which reopens only with a bout
  // left: a take-back that restored a completed result leaves none, and stays completed.
  it("asks this bout's Tournament to settle, after the Swiss round followed, never to reopen", async () => {
    const order: string[] = [];
    const swissAdvance = { onBoutPutBack: vi.fn(async () => void order.push('swiss')) };
    const completion = {
      settleAfterBout: vi.fn(async () => (order.push('settle'), true)),
      reopenForBoutUndone: vi.fn(),
    };
    await new MatchCompletionService(
      supabaseFor(POOL) as never,
      openEvent() as never,
      undefined,
      undefined,
      swissAdvance as never,
      completion as never,
    ).onBoutPutBack('m1');

    expect(completion.settleAfterBout).toHaveBeenCalledWith('t1');
    expect(completion.reopenForBoutUndone).not.toHaveBeenCalled();
    expect(order).toEqual(['swiss', 'settle']);
  });

  it('never throws when the settle fails', async () => {
    const completion = { settleAfterBout: vi.fn().mockRejectedValue(new Error('down')) };
    await expect(
      new MatchCompletionService(
        supabaseFor(POOL) as never,
        openEvent() as never,
        undefined,
        undefined,
        undefined,
        completion as never,
      ).onBoutPutBack('m1'),
    ).resolves.toBeUndefined();
  });
});

describe('MatchCompletionService.onMatchVoided (S4)', () => {
  it("asks this bout's Tournament to settle, and advances nothing", async () => {
    // The last unfought Pool bout of a Pools-only Tournament voided: the Tournament ends.
    const bracketAdvance = { onMatchCompleted: vi.fn() };
    const swissAdvance = { onMatchCompleted: vi.fn() };
    const completion = { settleAfterBout: vi.fn().mockResolvedValue(true) };
    const supabase = supabaseFor(POOL);
    await new MatchCompletionService(
      supabase as never,
      openEvent() as never,
      bracketAdvance as never,
      undefined,
      swissAdvance as never,
      completion as never,
    ).onMatchVoided('m1');

    expect(completion.settleAfterBout).toHaveBeenCalledWith('t1');
    expect(bracketAdvance.onMatchCompleted).not.toHaveBeenCalled();
    expect(swissAdvance.onMatchCompleted).not.toHaveBeenCalled();
    expect(supabase.writes).toEqual([]);
  });

  it('never throws when the settle fails: the void is already written', async () => {
    const completion = { settleAfterBout: vi.fn().mockRejectedValue(new Error('down')) };
    await expect(
      new MatchCompletionService(
        supabaseFor(POOL) as never,
        openEvent() as never,
        undefined,
        undefined,
        undefined,
        completion as never,
      ).onMatchVoided('m1'),
    ).resolves.toBeUndefined();
  });
});

describe('MatchCompletionService.previewUncompletion', () => {
  it('names each bout an undo would clear by its code, never by its stored label', async () => {
    const fixture = bracketFixture(true);
    const phases = { config_json: { bracketSize: 4 }, tournaments: { weapon: 'longsword' } };
    fixture.matches = fixture.matches.map((row) =>
      row['id'] === 'match-final'
        ? { ...row, match_number_label: '1', phases, bracket_slots: { round: 2 } }
        : row,
    );

    const preview = await new MatchCompletionService(
      uncompleteSupabase(fixture) as never,
      { ...openEvent(), isEventOver: vi.fn().mockResolvedValue(false) } as never,
      { clearDownstreamOf: vi.fn() } as never,
    ).previewUncompletion('match-r1p1');

    expect(preview.affected.map((bout) => bout.label)).toEqual(['LSW-B-F-M1']);
  });
});
