/**
 * The recap of an Event: what `GET me/events/:eventId/recap` answers (rulings 1900 to 1929).
 *
 * A card is its kind and its values, never a finished sentence: the words are the page's, in the
 * reader's language. No name and no id of an opponent is in it (rulings 1902, 1917).
 *
 * Kept off the root barrel (`scripts/check-root-barrel.mjs`): load `@myclash/types/recap`.
 */
import type { MatchFormatConfig, PhaseType } from '@myclash/rules';

/** The round's token (`bracketToken`, or `S3` for Swiss): the page names it with `roundLabel`. A Pool: its name. */
export interface RecapStage {
  token: string | null;
  pool: string | null;
  /** The bout for third place: in a single elimination its token is `F`, the final's own. */
  bronze: boolean;
}

/** Her place in one Tournament, or her team's. */
export interface RecapPlace {
  tournament: string;
  weapon: string | null;
  /** Her team's name; null for a Fighter's own entry. */
  team: string | null;
  /** Null when the Tournament ended before its places were decided. */
  place: number | null;
  /** How many Fighters, or teams, the place is out of. */
  of: number | null;
  /** How far she went. */
  reached: RecapStage | null;
}

/** The rows `buildBoutFlow` draws from: she is always 'red', and the other side has no id. */
export interface RecapScoreLine {
  exchanges: {
    sequence: number;
    type: 'clean' | 'afterblow' | 'double' | 'no_exchange';
    occurredAt: string;
    clockTimeMs: number | null;
    scoringSide: 'red' | 'blue' | null;
    /** Already priced, the afterblow included: the page does no sum of its own. */
    scoreDelta: number | null;
    defenderDelta: number | null;
  }[];
  penalties: { sequence: number; occurredAt: string; side: 'red' | 'blue'; scoreDelta: number }[];
  /** The points the head referee added by hand, or took (ruling 2054). */
  corrections: { sequence: number; occurredAt: string; side: 'red' | 'blue'; points: number }[];
  matchFormat: MatchFormatConfig;
  phaseType: PhaseType;
  endReason: string | null;
}

export type RecapCard =
  | { kind: 'places'; best: RecapPlace; others: RecapPlace[] }
  | {
      kind: 'bestWin';
      weapon: string | null;
      team: string | null;
      hers: number;
      other: number;
      stage: RecapStage | null;
      at: string | null;
      line: RecapScoreLine | null;
    }
  /** `bouts` counts each bout once: she can be at the piste and at the table of the same one. */
  | { kind: 'crew'; piste: number; table: number; bouts: number; pistes: number }
  | { kind: 'taught'; titles: string[]; people: number }
  | { kind: 'workshops'; workshops: { title: string; instructors: string[] }[] }
  | { kind: 'teammates'; team: string; names: string[] }
  | { kind: 'winsInARow'; wins: number; bouts: number }
  | { kind: 'points'; points: number; bouts: number; fastestMs: number | null }
  | {
      kind: 'peopleMet';
      opponents: number;
      /** Null when it cannot be said: an opponent has no profile (ruling 1917), or there is none. */
      firstTime: number | null;
      clubs: { name: string; met: number }[];
    }
  | { kind: 'timeAtPiste'; ms: number }
  | {
      kind: 'medalBouts';
      bouts: { medal: 'final' | 'third'; weapon: string | null; at: string | null }[];
    }
  | { kind: 'thankYou'; fighters: number }
  | { kind: 'practice'; ms: number; others: number };

/** What she did, for the few words on the cover. */
export interface RecapDid {
  bouts: number;
  weapons: string[];
  crewBouts: number;
  followed: number;
  taught: number;
}

export type RecapAnswer =
  | { ready: false }
  | {
      ready: true;
      event: { name: string; startDate: string | null; endDate: string | null; timezone: string };
      person: {
        givenName: string;
        familyName: string;
        club: string | null;
        photoUrl: string | null;
      };
      did: RecapDid;
      /** Four at most: the cover is the page's own. */
      cards: RecapCard[];
    };
