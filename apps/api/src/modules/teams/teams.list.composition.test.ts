/**
 * The Teams list carries each team's composition (slice 7a, Call 41): the real `list`,
 * `compositionsOf` and `teamWireOf` over seeded tables. The controller's double answers `[]`, so a
 * case there would hold with `composition` gone from the wire; this one does not.
 *
 * The story: Tournament A holds the rule "at most one Reserve", and Lyon has two. Tournament B
 * holds no rule, and Paris is on it. Tournament W holds "at least one woman on the seats" (slice
 * 7b): Nantes seats Zoé, whose gender is not known, and Sam, a man. Lina keeps score (read-only).
 */
import { describe, expect, it } from 'vitest';
import { mayReadContactFields } from '../../common/auth/contact-fields';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import type { ContactQuestion } from './composition/withhold';
import { TeamsService } from './teams.service';

const T_A = '55555555-5555-4555-8555-555555555555';
const T_B = '66666666-6666-4666-8666-666666666666';
const T_W = '77777777-7777-4777-8777-777777777777';
const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARIS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NANTES = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const LINA = 'u-lina';
/** An editor's answer: the list as it is. */
const EDITOR: ContactQuestion = async () => true;

const team = (id: string, tournamentId: string, name: string, slots: unknown[]) => ({
  id,
  tournament_id: tournamentId,
  name,
  slug: name.toLowerCase(),
  size: 2,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: slots,
});

const slot = (personId: string, position: number | null) => ({
  id: `slot-${personId}`,
  position,
  person_id: personId,
  is_captain: false,
  retired_at: null,
  persons: { given_name: personId, family_name: 'Test', global_person_id: null },
});

const entry = (id: string, gender: string | null) => ({
  id,
  gender_category: gender,
  claimed_by_user_id: null,
  global_persons: null,
});

function setup() {
  const db = mockSupabase({
    tournaments: {
      rows: [
        { id: T_A, weapon: 'longsword', team_rules: [{ kind: 'reserves', max: 1 }] },
        { id: T_B, weapon: 'longsword', team_rules: [] },
        { id: T_W, weapon: 'longsword', team_rules: [{ kind: 'women', min: 1 }] },
      ],
    },
    teams: {
      rows: [
        team(LYON, T_A, 'Lyon', [
          slot('anna', 1),
          slot('ben', 2),
          slot('david', null),
          slot('elsa', null),
        ]),
        team(PARIS, T_B, 'Paris', [slot('fay', 1), slot('gil', 2)]),
        team(NANTES, T_W, 'Nantes', [slot('zoe', 1), slot('sam', 2)]),
      ],
    },
    persons: { rows: [entry('zoe', null), entry('sam', 'man')] },
    team_member_ratings: { rows: [] },
    team_rule_exceptions: { rows: [] },
    matches: { rows: [] },
    // Seeded so a read of it is recorded with its projection (an unseeded table throws).
    platform_roles: { rows: [] },
  });
  return { db, teams: new TeamsService({ service: db.service } as never, {} as never) };
}

describe('the Teams list carries the composition (Call 41)', () => {
  it("Lyon's two Reserves break the rule of one, on Lyon's wire", async () => {
    const [lyon] = await setup().teams.list(T_A, EDITOR);
    expect(lyon?.composition).toStrictEqual({
      verdict: 'breaks',
      findings: [
        {
          kind: 'reserves',
          status: 'breaks',
          numbers: { count: 2, max: 1 },
          personIds: [],
          reason: null,
          acceptable: true,
          accepted: false,
        },
      ],
      rulesUnreadable: false,
    });
  });

  it('a Tournament with no rule: Paris carries composition null, not an absent key', async () => {
    const [paris] = await setup().teams.list(T_B, EDITOR);
    expect(paris).toHaveProperty('composition', null);
  });
});

/** C12 at the list's wire (slice 7b, Call 56): a women finding only for the organisers. */
describe('the list as Lina reads it', () => {
  const linasQuestion =
    (db: ReturnType<typeof mockSupabase>): ContactQuestion =>
    () =>
      mayReadContactFields(db as never, 'read_only', LINA);

  it('a Tournament with no women rule reads no platform_roles for her (the anti-goal)', async () => {
    const { db, teams } = setup();
    const [lyon] = await teams.list(T_A, linasQuestion(db));
    expect(lyon?.composition?.findings.map((finding) => finding.kind)).toEqual(['reserves']);
    expect(selectsFor(db.from, 'platform_roles')).toEqual([]);
  });

  it('Nantes under a women rule: no women finding, the verdict whole, and the fact withheld', async () => {
    const { db, teams } = setup();
    const [nantes] = await teams.list(T_W, linasQuestion(db));
    expect(nantes?.composition).toStrictEqual({
      verdict: 'missing',
      findings: [],
      rulesUnreadable: false,
      withheld: true,
    });
    // Her tier was read once, to answer the question.
    expect(selectsFor(db.from, 'platform_roles')).toEqual(['role']);
  });

  it("an editor reads Nantes's women finding naming Zoé", async () => {
    const [nantes] = await setup().teams.list(T_W, EDITOR);
    expect(nantes?.composition?.findings).toMatchObject([
      { kind: 'women', status: 'missing', personIds: ['zoe'], reason: 'gender_unknown' },
    ]);
    expect(nantes?.composition).not.toHaveProperty('withheld');
  });
});
