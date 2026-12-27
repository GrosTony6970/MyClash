/** One Swiss phase of two fighters and its standings, for the tests of `SwissStandingsService`. */
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { RulesetResolver } from '../matches/ruleset-resolver.service';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { asSupabase as as, swissConfig } from './swiss.fixtures';
import { SwissStandingsService } from './swiss-standings.service';

/**
 * An entrant of p1, in the shape the standings reader joins names from.
 *
 * Richer than the pairing fixtures' entrant: the standings table shows a
 * person, so the registration embed has to reach one.
 */
export const standingsEntrant = (
  registrationId: string,
  givenName: string,
  withdrawnAtRound: number | null = null,
): SupabaseRow => ({
  phase_id: 'p1',
  registration_id: registrationId,
  withdrawn_at_round: withdrawnAtRound,
  registrations: {
    id: registrationId,
    persons: {
      id: `person-${registrationId}`,
      given_name: givenName,
      family_name: 'Fighter',
      clubs: null,
    },
  },
});

export const round = (id: string, roundNumber: number, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  phase_id: 'p1',
  round_number: roundNumber,
  status: 'completed',
  bye_registration_id: null,
  ...over,
});

/** A completed bout of `roundId`, won by `winner` unless told otherwise. */
export const bout = (
  id: string,
  roundId: string,
  red: string,
  blue: string,
  over: SupabaseRow = {},
): SupabaseRow => ({
  id,
  phase_id: 'p1',
  swiss_round_id: roundId,
  status: 'completed',
  end_reason: null,
  red_registration_id: red,
  blue_registration_id: blue,
  red_score: 5,
  blue_score: 3,
  winner_registration_id: red,
  ...over,
});

export const build = (over: Record<string, unknown> = {}) => {
  const supabase = mockSupabase({
    level_picks: { rows: [] },
    tournaments: {
      rows: [
        {
          id: 't1',
          ruleset_code: 'Generic_PointsCap',
          ruleset_version: '1.0.0',
          ruleset_config: null,
          scoring_config_json: null,
        },
      ],
    },
    phases: {
      rows: [
        { id: 'p1', type: 'swiss', tournament_id: 't1', config_json: swissConfig() },
        // Another tournament's Swiss phase.
        { id: 'p2', type: 'swiss', tournament_id: 't2', config_json: swissConfig() },
      ],
    },
    swiss_entrants: {
      rows: [
        standingsEntrant('r1', 'Ada'),
        standingsEntrant('r2', 'Grace'),
        // Another phase's entrant.
        { ...standingsEntrant('rX', 'Nobody'), phase_id: 'p2' },
      ],
    },
    swiss_rounds: { rows: [round('sr1', 1)] },
    matches: { rows: [bout('m1', 'sr1', 'r1', 'r2')] },
    exchanges: { rows: [] as SupabaseRow[] },
    match_forfeits: { rows: [] as SupabaseRow[] },
    ...over,
  });
  return {
    supabase,
    service: new SwissStandingsService(
      as(supabase),
      new RulesetResolver(as(supabase), createRulesetRegistry()),
    ),
  };
};

/** entrantId -> Swiss points, which is what the table is ranked on. */
export const points = (rows: Array<{ entrantId: string; stats: Record<string, unknown> }>) =>
  Object.fromEntries(rows.map((r) => [r.entrantId, r.stats['swissPts']]));
