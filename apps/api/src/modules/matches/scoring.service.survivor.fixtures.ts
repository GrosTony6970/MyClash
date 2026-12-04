import { hit, storedBout } from './scoring.service.corrections.fixtures';

/**
 * A survivor bout on the server (slice 3 plan, S2 and S3): Paris (red) against Lyon (blue), teams
 * of 3, "each team on its own, 5 points". A team is out when each of its Fighters has taken 5.
 * The cap of 10 is hidden under survivor; on a bout not under survivor it ends the bout.
 */

/** The bout's copy of its rules, with survivor's rule in it; `bestOf` for every phase. */
export const survivorRules = (bestOf = 1) => ({
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  ruleset_config: {
    matchFormat: {
      pointCap: 10,
      bestOf: { pool: bestOf, bracket: bestOf, finals: bestOf },
      levelAtTime: {
        pool: [{ kind: 'draw' }],
        bracket: [{ kind: 'sudden_death' }],
        finals: [{ kind: 'sudden_death' }],
      },
      teamSwap: { count: 'points', every: 5, who: 'own' },
    },
  },
  scoring_config_json: {},
});

/** A team bout in play, each team's size as the read embeds it. */
export const teamBout = (over: Record<string, unknown> = {}) =>
  storedBout({
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: 'team-paris',
    blue_team_id: 'team-lyon',
    red_team: { size: 3 },
    blue_team: { size: 3 },
    status: 'running',
    winner_registration_id: null,
    winner_team_id: null,
    end_reason: null,
    red_score: 0,
    blue_score: 0,
    match_rules: survivorRules(),
    ...over,
  });

/** Paris hits Lyon's Fighter number `position` for `value`; no `position`: the hit has no stamp. */
export const parisHits = (seq: number, value: number, position?: number) => ({
  ...hit(seq, 'red', value),
  red_position: null,
  blue_position: position ?? null,
});

/** Lyon hits Paris's Fighter number `position` for `value`. */
export const lyonHits = (seq: number, value: number, position: number) => ({
  ...hit(seq, 'blue', value),
  red_position: position,
  blue_position: null,
});

/** Paris's hits on Lyon's numbers, in order: `[value, position]`. */
export const sheet = (hits: Array<[number, number?]>) =>
  hits.map(([value, position], i) => parisHits(i + 1, value, position));
