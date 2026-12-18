import type { TournamentBracketSlotWire } from '@myclash/types/bracket-side';

/** One bout the call picker offers (spec "An Armoury call", ruling 1406). */
export interface PickerBout {
  matchId: string;
  /** The bout's code (`roundCode`), never its stored label. */
  code: string;
  red: string;
  blue: string;
  /** Red's team size plus blue's: the Fighters the bout brings to the call. */
  fighters: number;
  where: 'pool' | 'bracket';
  ticked: boolean;
}

/**
 * The fields of a Pool of `GET tournaments/:id/pools-with-matches` this reads. No exported type
 * exists: the API types `matches` as `unknown[]`.
 */
export interface PoolRead {
  poolId: string;
  matches: {
    id: string;
    status: string;
    red_team_id: string | null;
    blue_team_id: string | null;
    roundCode: string;
  }[];
}

export type PickerTeams = ReadonlyMap<string, { name: string; size: number }>;

/** A bout with both teams known to the Tournament, still to be fought; null for any other. */
function boutOf(
  teams: PickerTeams,
  bout: { matchId: string; code: string; status: string; red: string | null; blue: string | null },
  where: PickerBout['where'],
): PickerBout | null {
  const red = bout.red ? teams.get(bout.red) : undefined;
  const blue = bout.blue ? teams.get(bout.blue) : undefined;
  if (bout.status !== 'scheduled' || !red || !blue) return null;
  return {
    matchId: bout.matchId,
    code: bout.code,
    red: red.name,
    blue: blue.name,
    fighters: red.size + blue.size,
    where,
    ticked: false,
  };
}

/**
 * Every scheduled bout with two known teams, the Pools' first, in the reads' order. Ticked: the
 * first such bout of each Pool that is not in a live call (`inLiveCall`), so one press rolls for
 * the next bout of every Pool. The reads hold every pool round's Pools (ruling 1434): a Pool whose
 * bouts are all fought offers none, a prepared Pool with no teams yet offers none, so the bouts
 * ticked are those of the round being fought. Bracket bouts are offered, never ticked. A null bracket read gives none.
 */
export function pickerBoutsOf(
  pools: readonly PoolRead[],
  bracket: { slots: readonly TournamentBracketSlotWire[] } | null,
  inLiveCall: ReadonlySet<string>,
  teams: PickerTeams,
): PickerBout[] {
  const fromPools = pools.flatMap((pool) => {
    const bouts = pool.matches.flatMap((m) => {
      const one = { matchId: m.id, code: m.roundCode, status: m.status };
      return boutOf(teams, { ...one, red: m.red_team_id, blue: m.blue_team_id }, 'pool') ?? [];
    });
    const first = bouts.find((bout) => !inLiveCall.has(bout.matchId));
    return bouts.map((bout) => (bout === first ? { ...bout, ticked: true } : bout));
  });
  const fromBracket = (bracket?.slots ?? []).flatMap((slot) => {
    if (!slot.matchId) return [];
    const one = { matchId: slot.matchId, code: slot.roundCode, status: slot.status };
    return boutOf(teams, { ...one, red: slot.redSideId, blue: slot.blueSideId }, 'bracket') ?? [];
  });
  return [...fromPools, ...fromBracket];
}
