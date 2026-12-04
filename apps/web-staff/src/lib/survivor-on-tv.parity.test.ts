/**
 * One pricer (slice 4, call 23): survivor's count on the hall TV and on the pad agree. The TV counts
 * each hit by the points the server stored on it (`survivorOnTv`, `@myclash/ui/team-show`, read
 * from the BUILT dist as the TV gets it); the pad prices the same listed row from its buttons
 * (`survivorCueTally`, through `takenRowOf`). The stored points here are what the server writes:
 * `exchangeDeltas` under the bout's afterblow mode. `packages/ui` cannot import the pad, so the
 * check lives here.
 */
import { DEFAULT_MATCH_FORMAT_CONFIG, exchangeDeltas, type AfterblowMode } from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { survivorOnTv, type TvBout } from '@myclash/ui/team-show';
import { describe, expect, it } from 'vitest';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { survivorCueTally } from './swap-cue';

const OWN_5 = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamSwap: { count: 'points', every: 5, who: 'own' } as const,
};
const SIZE_3 = { size: 3, members: [] };

/** The buttons of each listed row, and the numbers stamped on each side. */
const PRESSED = [
  { type: 'clean', striker: 'blue', first: 2, after: null, red: 1, blue: null },
  { type: 'afterblow', striker: 'red', first: 3, after: 1, red: 2, blue: 3 },
  { type: 'afterblow', striker: 'blue', first: 2, after: 2, red: 3, blue: 1 },
  { type: 'double', striker: null, first: null, after: null, red: 1, blue: 1 },
  { type: 'clean', striker: 'red', first: 1, after: null, red: null, blue: null },
] as const;

/** The rows the server lists, with the points it stored under `mode`. */
function listed(mode: AfterblowMode): ExchangeRow[] {
  return PRESSED.map((p, i) => {
    const hit = {
      type: p.type,
      firstStrikerColor: p.striker,
      firstStrikeValue: p.first,
      afterblowValue: p.after,
    };
    const stored = exchangeDeltas(hit, mode, 'points');
    return {
      id: `x${i}`,
      client_uuid: `u${i}`,
      sequence: i + 1,
      type: p.type,
      voided: false,
      occurredAt: '2026-12-04T10:00:00.000Z',
      round_number: 1,
      first_striker_color: p.striker,
      first_strike_value: p.first,
      afterblow_value: p.after,
      red_position: p.red,
      blue_position: p.blue,
      red_score_delta: stored.red,
      blue_score_delta: stored.blue,
    };
  });
}

const TV: TvBout = {
  matchFormat: OWN_5,
  phaseType: 'pool',
  matchNumberLabel: 'P1',
  currentRound: 1,
  bestOf: 1,
  redSideId: 'team-lyon',
  blueSideId: 'team-paris',
  redTeam: SIZE_3,
  blueTeam: SIZE_3,
  lineups: [],
};

describe('survivor on the TV and on the pad: one pricer', () => {
  it.each<AfterblowMode>(['full', 'deductive'])(
    '%s: the same points on the same numbers',
    (mode) => {
      const rows = listed(mode);
      const bout = { matchFormat: OWN_5, afterblowMode: mode, redTeamSize: 3, blueTeamSize: 3 };
      const pad = survivorCueTally(
        { ...TEAM_BOUT, currentRound: 1, status: 'running' },
        { round: 1 },
        { activeExchanges: rows, pendingExchanges: [], sentExchanges: [], boutHeld: false },
        bout,
      );
      const tv = survivorOnTv(TV, rows);
      expect(tv).toEqual(pad);
      // Not a count of nothing: both sides took points, on numbers and with none.
      expect(tv!.red.byNumber).not.toEqual({});
      expect(tv!.blue.unnumbered).toBeGreaterThan(0);
    },
  );
});
