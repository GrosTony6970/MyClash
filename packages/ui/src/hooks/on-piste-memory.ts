import type { OnPiste, OnPisteAnswer } from '@myclash/types/lineups';
import type { DisplayMatch } from '../types/match-events';

/**
 * Who is on the piste, as a live scoreboard shows it (slice 2b, call 10). Pure: `useLiveMatch`
 * holds the memory and runs each read through here.
 *
 * The payload says 'unknown' for a team when the server could not read the line-ups. That is a
 * lost read, never "nobody": the side keeps the last answer that was not 'unknown', of the same
 * bout and the same team, on whichever side it was. A first 'unknown', another bout (the TV moved
 * on) or another team (a re-fill) shows nothing. A null after a name (a reset) shows nothing, and is
 * kept as the last answer.
 */
interface KeptSide {
  matchId: string;
  sideId: string | null;
  onPiste: OnPiste | null;
}

export interface OnPisteMemory {
  red: KeptSide | null;
  blue: KeptSide | null;
}

/** A bout as the hook hands it on: who is on is a Fighter or nobody, never 'unknown'. */
export type LiveDisplayMatch = Omit<DisplayMatch, 'redOnPiste' | 'blueOnPiste'> & {
  redOnPiste: OnPiste | null;
  blueOnPiste: OnPiste | null;
};

/**
 * The held answer is looked up by team, not by colour: after a colour swap a team's last known
 * Fighter follows it to its new side. The side's own entry is looked at first.
 */
function keptSide(
  held: Array<KeptSide | null>,
  matchId: string,
  sideId: string | null,
  answer: OnPisteAnswer | undefined,
): KeptSide {
  if (answer !== 'unknown') return { matchId, sideId, onPiste: answer ?? null };
  const same = held.find((kept) => kept?.matchId === matchId && kept.sideId === sideId);
  return { matchId, sideId, onPiste: same?.onPiste ?? null };
}

export function keepOnPiste(
  match: DisplayMatch,
  memory: OnPisteMemory,
): { match: LiveDisplayMatch; memory: OnPisteMemory } {
  const { red: heldRed, blue: heldBlue } = memory;
  const red = keptSide([heldRed, heldBlue], match.id, match.redSideId, match.redOnPiste);
  const blue = keptSide([heldBlue, heldRed], match.id, match.blueSideId, match.blueOnPiste);
  return {
    match: { ...match, redOnPiste: red.onPiste, blueOnPiste: blue.onPiste },
    memory: { red, blue },
  };
}
