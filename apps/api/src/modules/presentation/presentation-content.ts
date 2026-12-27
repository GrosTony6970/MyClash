/**
 * What the big screen says of the two sides of a presented bout (rulings 1826, 1833): the rules, as
 * plain functions over rows already read. `PresentationNumbersService` holds the reads.
 */
import { boutOutcomes } from '@myclash/rulesets';
import type { HeadToHead } from '@myclash/types/head-to-head';
import type { MedalCount } from '@myclash/types/medal-count';
import type { PresentedFighter } from '@myclash/types/presentation';
import { sideKey } from '@myclash/types/side-key';
import { GIVEN_UP_REASONS } from '../matches/forfeit-end-reason';
import type { SideColumns } from '../matches/winner-columns';

/** A bout of the Tournament, as the count of the bouts won reads it. */
export type TournamentBout = SideColumns & {
  status: string;
  started_at: string | null;
  end_reason: string | null;
  winner_registration_id: string | null;
  winner_team_id: string | null;
};

type SideNumbers = Pick<PresentedFighter, 'boutsWon' | 'hemaRank' | 'medals' | 'winRate'>;

/** The fewest counted bouts a win rate says something about (ruling 1834). */
const WIN_RATE_FROM = 10;

/**
 * "7 / 8": the bouts a side won, of the ones it fought. A bout given by forfeit before its Start was not
 * fought, as in the past meetings (ruling 1740). `sideId` is a Registration's or a team's.
 */
export function boutsWonIn(
  bouts: readonly TournamentBout[],
  sideId: string,
): { won: number; fought: number } | undefined {
  let won = 0;
  let fought = 0;
  for (const bout of bouts) {
    const redSideId = sideKey(bout.red_registration_id, bout.red_team_id);
    const blueSideId = sideKey(bout.blue_registration_id, bout.blue_team_id);
    if (bout.status !== 'completed' || (redSideId !== sideId && blueSideId !== sideId)) continue;
    if (bout.started_at === null && GIVEN_UP_REASONS.includes(bout.end_reason ?? '')) continue;
    const outcome = boutOutcomes({
      winnerSideId: sideKey(bout.winner_registration_id, bout.winner_team_id),
      redSideId,
      blueSideId,
      endReason: bout.end_reason,
    });
    fought += 1;
    if (outcome[redSideId === sideId ? 'red' : 'blue'] === 'win') won += 1;
  }
  return fought === 0 ? undefined : { won, fought };
}

/**
 * How often two teams met, and who won: over the bouts of their Tournament, the one a team exists in
 * (ruling 1838), whichever side each had. What counts as fought is `boutsWonIn`'s. Null: they never met.
 */
export function metOfTeams(bouts: readonly TournamentBout[], red: string, blue: string) {
  const between = bouts.filter(
    (bout) =>
      (bout.red_team_id === red && bout.blue_team_id === blue) ||
      (bout.red_team_id === blue && bout.blue_team_id === red),
  );
  const [ofRed, ofBlue] = [boutsWonIn(between, red), boutsWonIn(between, blue)];
  return ofRed && ofBlue ? { red: ofRed.won, blue: ofBlue.won, times: ofRed.fought } : null;
}

/** A whole percent, over the bouts the profile's "Global" tab counts. */
export function winRateOf({ matches, wins }: { matches: number; wins: number }) {
  return matches < WIN_RATE_FROM ? undefined : Math.round((wins / matches) * 100);
}

export const medalsOf = ({ gold, silver, bronze }: MedalCount): number => gold + silver + bronze;

/**
 * How often the two met, red as "A" (`HeadToHeadService.ofBout`). A draw and a loss for both are in
 * `times`, and on neither side. Null: they never met, or there is nothing to show.
 */
export function metOf(answer: HeadToHead | undefined) {
  if (!answer?.shown || answer.count.meetings === 0) return null;
  const { winsA, winsB, meetings } = answer.count;
  return { red: winsA, blue: winsB, times: meetings };
}

/**
 * Only the numbers that exist (ruling 1833). No medal and no rank are left out; a win rate of 0 % and
 * "0 / 3" are numbers.
 */
export function numbersThatExist(numbers: {
  boutsWon: SideNumbers['boutsWon'];
  hemaRank: number | null | undefined;
  medals: number | undefined;
  winRate: number | undefined;
}): SideNumbers {
  const { boutsWon, hemaRank, medals, winRate } = numbers;
  return {
    ...(boutsWon ? { boutsWon } : {}),
    ...(hemaRank ? { hemaRank } : {}),
    ...(medals ? { medals } : {}),
    ...(winRate === undefined ? {} : { winRate }),
  };
}
