/**
 * The blind entry's steps, with no React (slice 5, Calls 14-16, 25): what the tablet holds of a
 * bout's Orders (`readHeld`), the step a read opens on (`shownOf`), what a later read does to the
 * step on screen (`afterRead`), and each step's side. `useBlindOrders` holds the state and calls
 * these. What they know comes from the tablet only: `draftState` and `ordersIn`, never
 * `match.orders` (Call 25).
 */
import type { BoutTeam, DeclaredOrders } from '@myclash/types/lineups';
import type { MatchInfo } from '../components/MatchView';
import { weaponsOf } from '../lib/fighter-picker';
import { boutNames } from '../lib/held-hit';
import type { OrderTeamEntry } from '../offline/db';
import { dropDraft, draftState, type DraftState } from '../offline/orders-draft';
import { ordersIn } from '../offline/orders-store';
import { startWaitsFor } from '../offline/press-queue';
import { boutTeamIds } from './fighter-picker-taps';

export type BlindStep = 'first' | 'hidden' | 'second' | 'reveal';

/** A side of the bout as an entry step lists it: its colour, its team, its roster. */
export interface BlindSide {
  corner: 'red' | 'blue';
  teamId: string;
  teamName: string;
  team: BoutTeam;
  /** The weapon per number, only when it holds a label (slice 7c, Call 75): shown beside each number. */
  weapons?: readonly (string | null)[];
}

/** One place of an Order being entered: the number, and the member's row (none: an empty seat). */
export interface EntryPlace {
  position: number;
  teamSlotId: string | null;
}

export interface Shown {
  step: BlindStep;
  /** The first team's id while it is hidden (`draftState`): the other team is entered next. */
  draftTeamId: string | null;
  /** The pair on the reveal. */
  pair: DeclaredOrders | null;
  /** "Enter again" is offered: the bout is not started and no Start of it waits here. */
  again: boolean;
}

/** What the tablet holds of the bout's Orders, for the button and the dialog. */
export interface Held {
  draft: DraftState;
  pair: DeclaredOrders | null;
  startWaits: boolean;
}

/** The bout's two sides with a team and a roster known, red first. */
export function blindSides(match: MatchInfo): BlindSide[] {
  const bout = boutNames(match);
  const sides = [
    { corner: 'red' as const, teamId: match.redTeamId, team: match.redTeam, teamName: bout.red },
    {
      corner: 'blue' as const,
      teamId: match.blueTeamId,
      team: match.blueTeam,
      teamName: bout.blue,
    },
  ];
  return sides.flatMap(({ teamId, team, ...side }) =>
    teamId && team && team !== 'unknown'
      ? [{ ...side, teamId, team, ...weaponsOf(match, side.corner) }]
      : [],
  );
}

/**
 * The tablet's draft, pair and waiting Start of the bout; a draft of a team gone is dropped, a
 * side cleared too. A pair needs the bout's two teams: with fewer, it is not read.
 */
export async function readHeld(match: MatchInfo): Promise<Held> {
  const teamIds = boutTeamIds(match);
  let draft = await draftState(match.id);
  if (draft.teamId !== null && !teamIds.includes(draft.teamId)) {
    await dropDraft(match.id);
    draft = { state: 'none', teamId: null };
  }
  if (teamIds.length < 2) return { draft, pair: null, startWaits: false };
  const [pair, startWaits] = await Promise.all([
    ordersIn(match.id, teamIds),
    startWaitsFor(match.id),
  ]);
  return { draft, pair, startWaits };
}

/** The step a read opens on: the pair, else the hidden first Order, else red's entry. */
export function shownOf(match: MatchInfo, held: Held): Shown {
  const again = match.status === 'scheduled' && !held.startWaits;
  if (held.pair) return { step: 'reveal', draftTeamId: null, pair: held.pair, again };
  if (held.draft.state === 'hidden') {
    return { step: 'hidden', draftTeamId: held.draft.teamId, pair: null, again };
  }
  return { step: 'first', draftTeamId: null, pair: null, again };
}

/** The Order with its members' names, as the store keeps it. */
export function entryOf(side: BlindSide, places: readonly EntryPlace[]): OrderTeamEntry {
  const nameOf = (id: string | null) =>
    side.team.members.find((member) => member.teamSlotId === id)?.name ?? null;
  return {
    teamId: side.teamId,
    teamName: side.teamName,
    places: places.map(({ position, teamSlotId }) => ({
      position,
      teamSlotId,
      name: nameOf(teamSlotId),
    })),
  };
}

const isEntry = (step: BlindStep | undefined) =>
  step === 'first' || step === 'hidden' || step === 'second';

/** The step's side: red first; then the bout's team that is not the hidden one. */
export function sideOf(match: MatchInfo, shown: Shown | null): BlindSide | null {
  const sides = blindSides(match);
  if (!shown || shown.step === 'reveal') return null;
  if (shown.step === 'first') return sides.find((side) => side.corner === 'red') ?? null;
  return sides.find((side) => side.teamId !== shown.draftTeamId) ?? null;
}

/** The step a read shows next; `words`: `pad.blind.elsewhere`; `drop`: the draft goes unread. */
export type AfterRead = { next: Shown | null; words: boolean; drop: boolean };

/**
 * What a later read of the bout does to the step on screen; undefined: nothing. A pair found
 * while an Order is being entered is one the server holds: the entry closes with its words, and
 * the draft goes unread. A side cleared (a re-fill) closes an entry: none can be drawn, and the
 * next Start asks at red again. A hidden first Order that went unread (its team left the bout;
 * T11 review M-4): red's entry again. The reveal shows the pair this tablet follows now (I-1,
 * ruling 1255): another pair kept in place of the one it showed (its own refused) is shown, with
 * the same words; no pair left (refused, or voided by a re-fill) closes it.
 */
export function afterRead(
  showing: Shown | null,
  match: MatchInfo,
  read: Held,
): AfterRead | undefined {
  const step = showing?.step;
  if (isEntry(step) && read.pair) return { next: null, words: true, drop: true };
  if (isEntry(step) && blindSides(match).length < 2) {
    return { next: null, words: false, drop: false };
  }
  if ((step === 'hidden' || step === 'second') && read.draft.state !== 'hidden') {
    return { next: shownOf(match, read), words: false, drop: false };
  }
  if (step !== 'reveal') return undefined;
  const words = read.pair !== null && read.pair.clientUuid !== showing?.pair?.clientUuid;
  return { next: read.pair ? shownOf(match, read) : null, words, drop: false };
}
