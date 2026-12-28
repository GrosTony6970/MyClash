import { matchWeaponsOf } from '@myclash/types/seat-weapons';
import type { MatchRow, MatchSummary } from './match-row';

type Colour = 'red' | 'blue';
/** "Name", "Club"…: each `red…` field of the summary. A new one does not compile until it is moved below too. */
type SideField = {
  [Key in keyof MatchSummary]-?: Key extends `red${infer Field}` ? Field : never;
}[keyof MatchSummary];
type Side = { [Field in Exclude<SideField, 'SideId'>]-?: MatchSummary[`red${Field}`] };

const NOT_KNOWN: Side = {
  Name: '',
  Club: null,
  Colour: null,
  LogoUrl: null,
  TeamSlug: null,
  Team: null,
};

const sideOf = (summary: MatchSummary, colour: Colour): Side => ({
  Name: summary[`${colour}Name`],
  Club: summary[`${colour}Club`],
  Colour: summary[`${colour}Colour`],
  LogoUrl: summary[`${colour}LogoUrl`],
  TeamSlug: summary[`${colour}TeamSlug`],
  Team: summary[`${colour}Team`],
});

/**
 * The summary, with each side's name on that side of the bout as it stands now (ruling 1982).
 *
 * The race: the bout's row and its summary are two reads, and the live channel pushes the row alone. After a colour swap
 * the page held the new sides and the old names until the summary was read, or for good when that read failed: it said
 * that the loser had won. The summary says whose names it holds (`redSideId`, `blueSideId`), so whichever of the two is
 * the older, a side has its own name. A side that the summary does not know has none until the next summary.
 *
 * A summary that does not say its sides comes back as it is: an older API's, and the empty one of a read that failed.
 */
export function summaryOnSides(
  summary: MatchSummary,
  match: Pick<MatchRow, 'redSideId' | 'blueSideId'>,
): MatchSummary {
  const { redSideId, blueSideId } = summary;
  if (redSideId === undefined) return summary;
  if (redSideId === match.redSideId && blueSideId === match.blueSideId) return summary;

  const colourOf = (side: string | null): Colour | null =>
    side === redSideId ? 'red' : side === blueSideId ? 'blue' : null;
  const [redWas, blueWas] = [colourOf(match.redSideId), colourOf(match.blueSideId)];
  const onRed = redWas ? sideOf(summary, redWas) : NOT_KNOWN;
  const onBlue = blueWas ? sideOf(summary, blueWas) : NOT_KNOWN;
  const weapons = matchWeaponsOf(summary.matchWeapons);
  return {
    ...summary,
    redSideId: match.redSideId,
    blueSideId: match.blueSideId,
    redName: onRed.Name,
    blueName: onBlue.Name,
    redClub: onRed.Club,
    blueClub: onBlue.Club,
    redColour: onRed.Colour,
    blueColour: onBlue.Colour,
    redLogoUrl: onRed.LogoUrl,
    blueLogoUrl: onBlue.LogoUrl,
    redTeamSlug: onRed.TeamSlug,
    blueTeamSlug: onBlue.TeamSlug,
    redTeam: onRed.Team,
    blueTeam: onBlue.Team,
    ...(weapons && {
      matchWeapons: {
        red: redWas ? weapons[redWas] : [],
        blue: blueWas ? weapons[blueWas] : [],
      },
    }),
  };
}
