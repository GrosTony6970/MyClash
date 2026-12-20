import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  supabaseChain,
  type SupabaseRow,
} from '../../../common/testing/supabase-chain';
import { draftBracket } from './draft-bracket';
import { answer } from './mcp-answer';
import {
  bout,
  caller,
  createDraftFromAction,
  harness,
  id,
  PHASE,
  registrationsOf,
  resetWorld,
  savedDraft,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';

/**
 * What `draft_bracket`'s note says fills the bracket, and when, for the Tournament as it is now
 * (`fillNote`). Generate makes the bracket empty. The end of a bout of the last pool round fills it
 * (`maybePopulateBracket`); a bracket made after that bout stays empty until "Auto-populate bracket".
 */
const R2 = id(60);
const ONE_ROUND = {
  start: 'pools',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'single_elim',
};
const TWO_ROUNDS = { ...ONE_ROUND, poolRounds: 2, cuts: [{ goOn: 8, by: 'overall' }] };
/** No `phaseType`: the note names the type judged, the format's ending, first. */
const JUDGED =
  "With no type given, the bracket is single elimination: the ending of the Tournament's format.";
const EMPTY = `${JUDGED} Once applied, the bracket is empty.`;
const PRESS = 'somebody presses "Auto-populate bracket" on the Bracket page of MyClash.';

const phase = (phaseId: string, round: number): SupabaseRow => ({
  id: phaseId,
  tournament_id: TOURNAMENT,
  type: 'pool',
  round,
  drawn_at: null,
  config_json: {},
});
const fought = (phaseId: string, ...statuses: string[]) =>
  statuses.map((status, i) => bout({ id: id(500 + i), phase_id: phaseId, status }));

async function noteOf() {
  const h = harness();
  const answer = (await draftBracket(
    { event: 'fal-2026', tournament: 'longsword-open' },
    caller,
    h.deps,
  )) as { note?: string };
  return { h, note: answer.note };
}

beforeEach(() => {
  resetWorld();
  world.decoys = [];
  world.formatJson = ONE_ROUND;
  world.registrations = registrationsOf(8);
  createDraftFromAction.mockResolvedValue(savedDraft({ readable: [] }));
});

describe("draft_bracket's note on what fills the bracket", () => {
  it('a Pool bout still to come: MyClash fills it at its end', async () => {
    world.phases = [phase(PHASE, 1)];
    world.matches = fought(PHASE, 'completed', 'scheduled');
    const { h, note } = await noteOf();
    expect(note).toBe(`${EMPTY} MyClash fills it by itself at the end of the last Pool bout.`);
    expect(selectsFor(h.supabase.from, 'matches')).toEqual(['id']);
    expect(filtersFor(h.supabase.from, 'matches', 'eq')).toEqual([['phase_id', PHASE]]);
    expect(filtersFor(h.supabase.from, 'matches', 'not')).toEqual([
      ['status', 'in', '(completed,voided)'],
    ]);
  });

  it('every Pool bout ended or voided: the button', async () => {
    world.phases = [phase(PHASE, 1)];
    world.matches = fought(PHASE, 'completed', 'voided');
    expect((await noteOf()).note).toBe(
      `${EMPTY} The last Pool bout has ended already, so it stays empty until ${PRESS}`,
    );
  });

  it('two pool rounds: the bouts of round 2, not those of round 1', async () => {
    world.formatJson = TWO_ROUNDS;
    world.phases = [phase(PHASE, 1), phase(R2, 2)];
    world.matches = [...fought(PHASE, 'scheduled'), ...fought(R2, 'completed')].map((row, i) => ({
      ...row,
      id: id(600 + i),
    }));
    expect((await noteOf()).note).toBe(
      `${EMPTY} The last bout of pool round 2 has ended already, so it stays empty until ${PRESS}`,
    );
  });

  // n2: the bracket waits for the Upper Pools alone (`lastRoundGate`), and any bout of the round
  // that ends after them fills it, a Lower one too.
  const PLACES_ONLY = {
    ...TWO_ROUNDS,
    cuts: [{ goOn: 8, by: 'overall', tiers: { lower: 8, back: { way: 'places' } } }],
  };
  const UPPER_ONLY =
    `${EMPTY} It seeds from the Upper Pools alone: MyClash fills it by itself at the end of a ` +
    'bout of pool round 2, once every one of their bouts has ended.';
  const lowerStillFought = () => {
    world.formatJson = PLACES_ONLY;
    world.phases = [phase(PHASE, 1), phase(R2, 2)];
    world.matches = [...fought(PHASE, 'completed'), ...fought(R2, 'completed', 'running')].map(
      (row, i) => ({ ...row, id: id(600 + i) }),
    );
  };

  it('round 2 with levels, places only, its Lower Pool still fought: filled once the Upper Pools are over', async () => {
    lowerStillFought();
    expect((await noteOf()).note).toBe(UPPER_ONLY);
  });

  // NIT-4: a team Tournament seeds teams (ruling 1427): the sentence names no Fighter.
  it('the same in a team Tournament: the same words, no Fighter in them', async () => {
    lowerStillFought();
    world.entrantKind = 'team';
    world.teams = Array.from({ length: 8 }, (_, i) => ({
      id: id(310 + i),
      tournament_id: TOURNAMENT,
      seed: i + 1,
      created_at: '2026-03-01T08:00:00.000Z',
      out_status: null,
    }));
    const { h, note } = await noteOf();
    expect(note).toBe(UPPER_ONLY);
    expect(queriedTables(h.supabase.from)).toContain('teams');
  });

  it('two pool rounds, round 2 not made yet: filled at the end of its last bout', async () => {
    world.formatJson = TWO_ROUNDS;
    world.phases = [phase(PHASE, 1)];
    world.matches = fought(PHASE, 'completed');
    expect((await noteOf()).note).toBe(
      `${EMPTY} MyClash fills it by itself at the end of the last bout of pool round 2.`,
    );
  });

  it('no Pools in the format: filled from the Registrations by the button', async () => {
    world.formatJson = { ...ONE_ROUND, start: 'none' };
    expect((await noteOf()).note).toBe(
      `${EMPTY} With no Pools, it is filled from the Registrations when ${PRESS.replace(/\.$/, '')}.`,
    );
  });

  it('a format ending in double elimination: the note names that type', async () => {
    world.formatJson = { ...ONE_ROUND, ending: 'double_elim' };
    expect((await noteOf()).note).toMatch(
      /^With no type given, the bracket is double elimination: the ending of the Tournament's format\. Once applied/,
    );
  });

  it('a type Claude gives: the note does not name it', async () => {
    const answer = (await draftBracket(
      { event: 'fal-2026', tournament: 'longsword-open', phaseType: 'single_elim' },
      caller,
      harness().deps,
    )) as { note: string };
    expect(answer.note).toMatch(/^Once applied, the bracket is empty\./);
  });

  it('a Swiss phase: at the end of the last Swiss bout, else the button', async () => {
    world.formatJson = { ...ONE_ROUND, start: 'swiss' };
    expect((await noteOf()).note).toBe(
      `${EMPTY} MyClash fills it by itself when the last Swiss bout ends; if the Swiss phase is ` +
        `over already, it stays empty until ${PRESS}`,
    );
  });
});

// The note is worked out before the save: a read that failed after it would answer a failure for
// a draft that is saved and ready.
describe("draft_bracket's note, before the save", () => {
  it("a failed read of the last round's bouts: no draft saved, and the failure answered", async () => {
    world.phases = [phase(PHASE, 1)];
    const h = harness();
    const real = h.supabase.from.getMockImplementation()!;
    h.supabase.from.mockImplementation((table: string) =>
      table === 'matches'
        ? supabaseChain({ data: null, count: null, error: { message: 'down', code: 'XX000' } })
        : real(table),
    );
    const answered = await answer('draft_bracket', () =>
      draftBracket({ event: 'fal-2026', tournament: 'longsword-open' }, caller, h.deps),
    );
    expect(answered).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'MyClash could not answer this. Try again later.' }],
    });
    expect(queriedTables(h.supabase.from)).toContain('matches');
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
