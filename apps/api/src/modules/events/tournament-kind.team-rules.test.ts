/**
 * The Tournament takes its team rules (slice 7a, T5): through the REAL `updateTournament` over
 * seeded tables (`rules-write.fixtures`), and its DTO's schema.
 *
 * The story: Lyon's "Team Longsword" is a team Tournament of teams of 3 (longsword). Marc saves the
 * rule "at most one Reserve". The rules are a plain save (Call 14): no audit, even once a bout is
 * fought. An individual Tournament holds no team rule, and a switch to individual empties them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { problemOf } from '../../common/api-exception.filter';
import { writesTo } from '../../common/testing/supabase-chain';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { UpdateTournamentDto } from './dto/events.dto';
import {
  assertOrgRole,
  expectedOf,
  harness,
  ON_TF_1_0_0,
  refusal,
  type Row,
} from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

const RESERVES = [{ kind: 'reserves', max: 1 }];
const TEAM: Row = {
  ...ON_TF_1_0_0,
  entrant_kind: 'team',
  team_default_size: 3,
  max_waitlist: null,
  weapon: 'longsword',
  team_rules: [],
};
const INDIVIDUAL: Row = { ...ON_TF_1_0_0, entrant_kind: 'individual', team_rules: [] };

const save = (row: Row, body: Row, tables = {}) => {
  const h = harness(row, {}, tables);
  return { h, done: h.svc.updateTournament('t1', body as never, 'u1') };
};
const written = (h: ReturnType<typeof harness>) => writesTo(h.db, 'tournaments')[0]?.row as Row;

describe('the save of the team rules', () => {
  it('a team Tournament saves "at most one Reserve": the update writes the list exactly', async () => {
    const { h, done } = save(TEAM, { teamRules: RESERVES });
    await done;
    expect(written(h)['team_rules']).toEqual(RESERVES);
  });

  it('a save that does not send the rules leaves them', async () => {
    const { h, done } = save({ ...TEAM, team_rules: RESERVES }, { name: 'Team Sabre' });
    await done;
    expect(written(h)).not.toHaveProperty('team_rules');
  });

  it('an individual Tournament with a rule: 400 entrant_kind_field, nothing written', async () => {
    const { h, done } = save(INDIVIDUAL, { teamRules: RESERVES });
    const { status, body } = await refusal(done);
    expect(status).toBe(400);
    expect(body).toEqual({
      code: 'entrant_kind_field',
      field: 'teamRules',
      message: 'An individual Tournament has no team rule.',
    });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('an individual Tournament with no rule ([]): taken', async () => {
    const { h, done } = save(INDIVIDUAL, { teamRules: [] });
    await done;
    expect(written(h)['team_rules']).toEqual([]);
  });

  it('a switch to individual empties the rules: the array [], never the string', async () => {
    const { h, done } = save({ ...TEAM, team_rules: RESERVES }, { entrantKind: 'individual' });
    await done;
    expect(written(h)).toMatchObject({ entrant_kind: 'individual', team_default_size: null });
    expect(Array.isArray(written(h)['team_rules'])).toBe(true);
    expect(written(h)['team_rules']).toEqual([]);
  });

  /** A running team Tournament whose first Pool bout is fought: its settings are locked. */
  const fought = {
    phases: { rows: [{ id: 'p1', type: 'pool', tournament_id: 't1' }] },
    matches: {
      rows: [{ id: 'm1', phase_id: 'p1', status: 'completed', match_number_label: null }],
    },
  };
  const running: Row = { ...TEAM, status: 'running' };

  it('a lock-time save (a bout fought) of the rules alone: taken, no audit (Call 14)', async () => {
    // The same Tournament refuses a cap change: its settings are locked.
    const capped = save(running, { rulesetConfig: { matchFormat: { pointCap: 9 } } }, fought);
    expect((await refusal(capped.done)).body['code']).toBe('rules_change_needs_audit');

    const { h, done } = save(running, { teamRules: RESERVES }, fought);
    await done;
    expect(written(h)['team_rules']).toEqual(RESERVES);
  });

  describe('a body that mixes the rules with a locked scoring change, a bout fought', () => {
    const mixed = { teamRules: RESERVES, rulesetConfig: { matchFormat: { pointCap: 9 } } };

    it('a plain save: the lock answers, nothing written (the rules open no door)', async () => {
      const { h, done } = save(running, mixed, fought);
      expect((await refusal(done)).body['code']).toBe('rules_change_needs_audit');
      expect(writesTo(h.db, 'tournaments')).toEqual([]);
    });

    it('an audited save: the rules are another field, rules_change_mixed', async () => {
      const audit = {
        justification: 'The referees asked for a lower cap.',
        confirm: String(running['name']),
        expected: expectedOf(running),
      };
      const { h, done } = save(running, { ...mixed, audit }, fought);
      const { status, body } = await refusal(done);
      expect([status, body['code']]).toEqual([400, 'rules_change_mixed']);
      expect(body['message']).toContain('teamRules');
      expect(writesTo(h.db, 'tournaments')).toEqual([]);
      expect(h.db.rpc).not.toHaveBeenCalled();
    });
  });
});

describe('the save is held to the default size and the weapon (rules-fit)', () => {
  it('a size rule of 3 to 4 under the default size 5: 400 with the numbers, nothing written', async () => {
    const { h, done } = save(
      { ...TEAM, team_default_size: 5 },
      {
        teamRules: [{ kind: 'size', min: 3, max: 4 }],
      },
    );
    const { status, body } = await refusal(done);
    expect(status).toBe(400);
    expect(body).toMatchObject({
      code: 'team_default_size_outside_rule',
      min: 3,
      max: 4,
      defaultSize: 5,
    });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('a rating rule on a Tournament with no weapon: 400 team_rule_needs_weapon', async () => {
    const cap = [{ kind: 'team_rating_total', max: 6000, unratedAs: 1000 }];
    const { done } = save({ ...TEAM, weapon: null }, { teamRules: cap });
    expect((await refusal(done)).body).toMatchObject({ code: 'team_rule_needs_weapon' });
  });
});

describe("the DTO's schema", () => {
  const parse = (teamRules: unknown) => UpdateTournamentDto.schema.safeParse({ teamRules });

  it('takes the list, and refuses a number past its bound (at most 9 Reserves)', () => {
    expect(parse(RESERVES).success).toBe(true);
    expect(parse([{ kind: 'reserves', max: 10 }]).success).toBe(false);
  });

  it('a number past its bound is a 400, through the API’s own pipe', async () => {
    const pipe = new ZodOrClassValidationPipe({ whitelist: true, forbidNonWhitelisted: true });
    const meta = { type: 'body', metatype: UpdateTournamentDto } as const;
    const answerOf = (teamRules: unknown) =>
      Promise.resolve(pipe.transform({ teamRules }, meta)).then(
        () => 'taken',
        (error: unknown) => problemOf(error).statusCode,
      );
    expect(await answerOf(RESERVES)).toBe('taken');
    expect(await answerOf([{ kind: 'reserves', max: 10 }])).toBe(400);
  });

  it('refuses a kind outside the closed list (hard rule 5)', () => {
    expect(parse([{ kind: 'women', min: 1 }]).success).toBe(false);
  });
});
