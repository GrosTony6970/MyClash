import { describe, it, expect, vi } from 'vitest';
import { ConflictException, Logger } from '@nestjs/common';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type ChainResult,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { BracketAdvanceService } from './bracket-advance.service';
import {
  assertSlotMatchRewritable,
  loadSlotMatch,
  seatSlotMatch,
  syncMatchToSlot,
} from './bracket-match-sync';
import { rulesOf, withStampedRules } from './match-rules.fixtures';

/**
 * The voided-row precondition `hasBeenFought` is written against.
 *
 * `fought-match.ts` returns true for a voided bout whose clock had started, and
 * says so in its docstring — it is safe only because "callers exclude voided rows
 * before asking. Both do, at the query". Two queries carry that guard:
 * `dependentClosure` in bracket-dependents.ts, and `loadSlotMatch` here.
 *
 * A falsification sweep over every filter in this module found the second one
 * unguarded: dropping `.not('status', 'eq', 'voided')` from `loadSlotMatch` left
 * all 3,659 API tests green. (The first is covered, by *ignores voided history
 * rows and reports the slot as having no live match* in bracket-dependents.test.ts.)
 *
 * These are OUTCOME assertions, not argument assertions, which is why they are
 * here and not bolted onto bracket-advance.service.test.ts: that file's local
 * double is canned, and a canned double ignores filters entirely — no filter can
 * be load-bearing in a test whose fixture cannot narrow. A seeded `rows:` table
 * applies `.eq` and `.not` for real, so the row simply is not there.
 */

const client = (rows: SupabaseRow[]) =>
  mockSupabase(...withStampedRules({ matches: { rows } })).service as never;

/** A bout that ran and was then voided — the exact row the precondition excludes. */
const VOIDED_BUT_RAN: SupabaseRow = {
  id: 'm-voided',
  bracket_slot_id: 'slot-1',
  status: 'voided',
  started_at: '2026-08-17T10:00:00Z',
};

const LIVE_RUNNING: SupabaseRow = {
  id: 'm-live',
  bracket_slot_id: 'slot-1',
  status: 'running',
  started_at: '2026-08-17T11:00:00Z',
};

describe('loadSlotMatch', () => {
  it('does not return a voided row, however far that bout got', async () => {
    expect(await loadSlotMatch(client([VOIDED_BUT_RAN]), 'slot-1')).toBeNull();
  });

  it('returns the live row for the slot', async () => {
    const found = await loadSlotMatch(client([VOIDED_BUT_RAN, LIVE_RUNNING]), 'slot-1');
    expect(found?.id).toBe('m-live');
  });

  it('does not reach across slots', async () => {
    const other = { ...LIVE_RUNNING, id: 'm-elsewhere', bracket_slot_id: 'slot-2' };
    expect(await loadSlotMatch(client([other]), 'slot-1')).toBeNull();
  });
});

describe('a failed read of the slot’s bout is a fault, never "no bout" (ruling 1162)', () => {
  const unread = (answer: ChainResult) => mockSupabase({ matches: answer });
  const NO_ANSWER = { data: null, error: { code: '', message: 'TypeError: fetch failed' } };
  const FAULT = new OwnWordsError('the read of matches: no code');

  it('stops the question a slot edit asks before its write', async () => {
    quietFailedCalls();
    const { service } = unread(NO_ANSWER);
    await expect(assertSlotMatchRewritable(service as never, 'slot-1')).rejects.toEqual(FAULT);
  });

  it('stops an override before the slot moves', async () => {
    quietFailedCalls();
    const db = mockSupabase({ matches: NO_ANSWER, bracket_slots: { rows: [] } });
    const advance = new BracketAdvanceService(db as never);
    await expect(
      advance.overrideSlot('slot-1', { kind: 'individual', id: 'reg-a' }, null),
    ).rejects.toEqual(FAULT);
    expect(db.writes).toEqual([]);
  });

  it('a slot with one side known and no bout gets none', async () => {
    const db = unread(NONE);
    await expect(seatSlotMatch(db.service as never, 'slot-1', {}, null)).resolves.toBe(false);
    expect(db.writes).toEqual([]);
  });

  it('a populate makes no second bout, and a refusal that is no race is a refusal', async () => {
    quietFailedCalls();
    const db = unread(NO_ANSWER);
    await expect(
      seatSlotMatch(db.service as never, 'slot-1', {}, { bracket_slot_id: 'slot-1' }),
    ).rejects.toEqual(FAULT);
    expect(db.writes).toEqual([]);

    const taken = mockSupabase({
      matches: [NONE, { data: null, error: { code: '23505', message: '' } }, NONE],
    });
    await expect(
      seatSlotMatch(taken.service as never, 'slot-1', {}, { bracket_slot_id: 'slot-1' }),
    ).rejects.toMatchObject({ response: { code: 'database_refused' } });
  });
});

const NONE: ChainResult = { data: null, error: null };
/** `loadSlotMatch`'s read of a slot's live bout. */
const BOUT_READ =
  'id, status, started_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id';

describe('seatSlotMatch', () => {
  /**
   * A tablet can start a bout between the fill's started check and this write. The fill's own
   * sides would then move the Fighters of a bout under way, or clear one (slice 10 Call 2).
   */
  it('leaves a bout started since the fill’s started check, and says so', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const db = mockSupabase({ matches: { rows: [LIVE_RUNNING] } });
    const sides = { red_registration_id: 'reg-a', red_team_id: null };
    await expect(seatSlotMatch(db.service as never, 'slot-1', sides, null)).resolves.toBe(false);
    expect(db.writes).toEqual([]);
    expect(warn.mock.calls).toEqual([
      ['Slot slot-1 seated while match m-live is running — row left alone'],
    ]);
    warn.mockRestore();
  });
});

describe('assertSlotMatchRewritable', () => {
  /**
   * The one that matters. `hasBeenFought('voided', <non-null started_at>)` is
   * TRUE — the predicate is deliberately blind to voiding — so if the query stops
   * excluding voided rows, an operator can no longer edit a slot whose only bout
   * was cancelled. The bracket would be frozen by a bout nobody fought.
   */
  it('lets an operator edit a slot whose only bout was voided', async () => {
    await expect(
      assertSlotMatchRewritable(client([VOIDED_BUT_RAN]), 'slot-1'),
    ).resolves.toBeUndefined();
  });

  it('refuses when the slot has a live bout under way', async () => {
    await expect(
      assertSlotMatchRewritable(client([LIVE_RUNNING]), 'slot-1'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('allows the edit when the slot has no bout at all', async () => {
    await expect(assertSlotMatchRewritable(client([]), 'slot-1')).resolves.toBeUndefined();
  });
});

describe('syncMatchToSlot — a new bout of the slot', () => {
  // A change of the Tournament's rules between the stamp read and the insert misses the new
  // bout, so the bout is stamped again once it is in (R3).
  it('re-stamps it with the ruleset in force once it is in', async () => {
    const supabase = mockSupabase(
      ...withStampedRules({
        matches: { rows: [] },
        phases: { rows: [{ id: 'ph-1', tournament_id: 't-1' }] },
        tournaments: {
          rows: [{ id: 't-1', ruleset_code: 'Generic_PointsCap', ruleset_version: '1' }],
        },
      }),
    );
    // How many bouts were written when each stamp was asked.
    const boutsInAtStamp: number[] = [];
    const stamp = supabase.rpc.getMockImplementation();
    supabase.rpc.mockImplementation(async (name, args) => {
      boutsInAtStamp.push(writesTo(supabase, 'matches').length);
      return stamp!(name, args);
    });
    const slot = {
      id: 'slot-1',
      phase_id: 'ph-1',
      round: 1,
      position: 1,
      source_b_type: 'seed',
      registration_a_id: 'r-a',
      registration_b_id: 'r-b',
      team_a_id: null,
      team_b_id: null,
    };

    await syncMatchToSlot(supabase.service as never, slot, { onStarted: 'skip' });

    const writes = writesTo(supabase, 'matches');
    // The database moves the bouts not started; the server writes only the insert.
    expect(writes.map((write) => write.op)).toEqual(['insert']);
    expect(writes[0]?.row).toMatchObject({ match_rules_id: rulesOf('t-1') });
    // The copy holds the pair; the bout's row carries none of its own.
    expect(writes[0]?.row).not.toHaveProperty('ruleset_code');
    expect(writes[0]?.row).not.toHaveProperty('ruleset_version');
    expect(writes[0]?.row).not.toHaveProperty('ruleset_content_hash');
    // The stamp for the insert, then the stamp again once the bout is in.
    expect(supabase.rpc.mock.calls).toEqual([
      ['stamp_match_rules', { p_tournament_id: 't-1' }],
      ['stamp_match_rules', { p_tournament_id: 't-1' }],
    ]);
    expect(boutsInAtStamp).toEqual([0, 1]);
  });
});

// The reset of a grand final gets its bout only when it must be fought: it is a medal bout too.
it('labels the bout it makes from the settings of its phase', async () => {
  const supabase = mockSupabase(
    {
      matches: { rows: [] },
      phases: {
        rows: [
          {
            id: 'ph-1',
            tournament_id: 't-1',
            type: 'double_elim',
            config_json: { wbRounds: 2, lbRounds: 2, secondChanceTarget: 'gold' },
            tournaments: { entrant_kind: 'individual' },
          },
        ],
      },
    },
    { stamp_match_rules: () => ({ data: rulesOf('t-1'), error: null }) },
  );
  const reset = {
    id: 'slot-reset',
    phase_id: 'ph-1',
    round: 6,
    position: 1,
    source_b_type: 'winner_of',
    registration_a_id: 'r-a',
    registration_b_id: 'r-b',
    team_a_id: null,
    team_b_id: null,
  };
  await syncMatchToSlot(supabase.service as never, reset, { onStarted: 'skip' });
  expect(writesTo(supabase, 'matches')[0]?.row).toMatchObject({ match_number_label: 'F' });
});

describe('syncMatchToSlot — a slot of teams', () => {
  // A team bout's Registration ids are null: the sides are known by their team ids, and the bout
  // names both columns of each side as the slot holds them.
  const TEAM_SLOT = {
    id: 'slot-1',
    phase_id: 'ph-1',
    round: 1,
    position: 2,
    source_b_type: 'seed',
    registration_a_id: null,
    registration_b_id: null,
    team_a_id: 'team-a',
    team_b_id: 'team-b',
  };
  const TEAM_SIDES = {
    red_registration_id: null,
    red_team_id: 'team-a',
    blue_registration_id: null,
    blue_team_id: 'team-b',
  };
  const seeded = (matches: SupabaseRow[]) =>
    mockSupabase(
      ...withStampedRules({
        matches: { rows: matches },
        phases: { rows: [{ id: 'ph-1', tournament_id: 't-1' }] },
        tournaments: { rows: [{ id: 't-1', ruleset_code: 'TF_v1', ruleset_version: '1' }] },
      }),
    );

  it('creates the bout once both teams are known', async () => {
    const supabase = seeded([]);
    const changed = syncMatchToSlot(supabase.service as never, TEAM_SLOT, { onStarted: 'skip' });
    await expect(changed).resolves.toBe(true);

    const writes = writesTo(supabase, 'matches');
    expect(writes.map((write) => write.op)).toEqual(['insert']);
    expect(writes[0]?.row).toMatchObject({ bracket_slot_id: 'slot-1', ...TEAM_SIDES });
  });

  const boutHolding = (held: Record<string, string | null>) =>
    seeded([
      { id: 'm-1', bracket_slot_id: 'slot-1', status: 'scheduled', started_at: null, ...held },
    ]);

  it.each([
    ['with no side yet', {}],
    ['with another team on a side', { ...TEAM_SIDES, blue_team_id: 'team-c' }],
    [
      'with one of these teams on the other side and another team',
      { ...TEAM_SIDES, red_team_id: 'team-b', blue_team_id: 'team-c' },
    ],
  ])('rewrites the existing bout %s, in slot order: it changed', async (_, held) => {
    const supabase = boutHolding(held);
    const changed = syncMatchToSlot(supabase.service as never, TEAM_SLOT, { onStarted: 'skip' });
    await expect(changed).resolves.toBe(true);

    const writes = writesTo(supabase, 'matches');
    expect(writes.map((write) => write.op)).toEqual(['update']);
    expect(writes[0]?.row).toEqual(TEAM_SIDES);
    expect(selectsFor(supabase.from, 'matches')).toEqual([BOUT_READ]);
  });

  /**
   * Ruling 1398, for an advance and a slot override as for a fill: the swap (0294) moved every
   * per-colour column of the bout, so the bout is left as it is. Base: both written in slot order
   * (the swapped one's ids put back under its swapped scores).
   */
  it.each([
    ['with these sides already', TEAM_SIDES],
    [
      'with its colours swapped (0294)',
      { ...TEAM_SIDES, red_team_id: 'team-b', blue_team_id: 'team-a' },
    ],
  ])('leaves the existing bout %s unwritten: nothing changed', async (_, held) => {
    const supabase = boutHolding(held);
    const changed = syncMatchToSlot(supabase.service as never, TEAM_SLOT, { onStarted: 'skip' });
    await expect(changed).resolves.toBe(false);
    expect(writesTo(supabase, 'matches')).toEqual([]);
    expect(selectsFor(supabase.from, 'matches')).toEqual([BOUT_READ]);
  });

  it('leaves a bout under way as it is: nothing changed', async () => {
    const supabase = seeded([{ ...LIVE_RUNNING }]);
    const changed = syncMatchToSlot(supabase.service as never, TEAM_SLOT, { onStarted: 'skip' });
    await expect(changed).resolves.toBe(false);
    expect(writesTo(supabase, 'matches')).toEqual([]);
  });

  it('makes no bout while a team is still to come', async () => {
    const supabase = seeded([]);
    await syncMatchToSlot(
      supabase.service as never,
      { ...TEAM_SLOT, team_b_id: null },
      { onStarted: 'skip' },
    );
    expect(writesTo(supabase, 'matches')).toEqual([]);
  });
});
