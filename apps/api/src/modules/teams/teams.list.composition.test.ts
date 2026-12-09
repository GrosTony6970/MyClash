/**
 * The Teams list carries each team's composition (slice 7a, Call 41): the real `list`,
 * `compositionsOf` and `teamWireOf` over seeded tables. The controller's double answers `[]`, so a
 * case there would hold with `composition` gone from the wire; this one does not.
 *
 * The story: Tournament A holds the rule "at most one Reserve", and Lyon has two. Tournament B
 * holds no rule, and Paris is on it.
 */
import { describe, expect, it } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { TeamsService } from './teams.service';

const T_A = '55555555-5555-4555-8555-555555555555';
const T_B = '66666666-6666-4666-8666-666666666666';
const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARIS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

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

function setup() {
  const db = mockSupabase({
    tournaments: {
      rows: [
        { id: T_A, weapon: 'longsword', team_rules: [{ kind: 'reserves', max: 1 }] },
        { id: T_B, weapon: 'longsword', team_rules: [] },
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
      ],
    },
    team_member_ratings: { rows: [] },
    team_rule_exceptions: { rows: [] },
    matches: { rows: [] },
  });
  return new TeamsService({ service: db.service } as never, {} as never);
}

describe('the Teams list carries the composition (Call 41)', () => {
  it("Lyon's two Reserves break the rule of one, on Lyon's wire", async () => {
    const [lyon] = await setup().list(T_A);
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
    const [paris] = await setup().list(T_B);
    expect(paris).toHaveProperty('composition', null);
  });
});
