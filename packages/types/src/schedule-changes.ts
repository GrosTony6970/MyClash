/**
 * Undo and Redo of the schedule board (rulings 1860 to 1863): what the two buttons read, and what the
 * server answers. Ids and kinds only: each screen words them in its reader's language.
 */
import type { NamedBlock } from './programme-names';

/** What the person did. */
export type ScheduleChangeKind =
  | 'place'
  | 'free'
  | 'run'
  | 'group'
  | 'delay'
  | 'add_bar'
  | 'edit_bar'
  | 'delete_bar'
  | 'save_programme'
  | 'generate'
  | 'reset';

/** A bar of a change, with what names it: a deleted bar is no longer on the board. */
export interface ChangedBar extends NamedBlock {
  id: string;
  competitionId: string | null;
}

/** One change, as a button names it. */
export interface ScheduleChangeSummary {
  id: string;
  kind: ScheduleChangeKind;
  boutIds: string[];
  /** What the change did to its bouts: gave them a place, took it away, gave them another length where
   *  they are, or moved some of them. */
  bouts: 'placed' | 'taken_off' | 'length' | 'moved' | null;
  /** By day and start: a bar that was moved comes before the bars it pushed. */
  bars: ChangedBar[];
  /** Where the plan goes when the button is pressed: the days of the bars, and starts of the bouts, one
   *  an hour at most. */
  goesTo: { dayIndexes: number[]; starts: string[] };
}

/** The change each button acts on; null: nothing to undo, or to do again. */
export interface ScheduleChanges {
  undo: ScheduleChangeSummary | null;
  redo: ScheduleChangeSummary | null;
}

/**
 * - `done`: the plan is back, but for the bouts in `kept`, which have started.
 * - `changed`: these rows changed since. Nothing moved, and the change left the list.
 * - `gone`: a bout, a piste or a Tournament of it is no longer there. The same.
 * - `none`: there is no such change to act on: a second press, or the list of another day.
 */
export type ScheduleChangeAnswer =
  | { answer: 'done'; kept: string[] }
  | { answer: 'changed'; bars: string[]; bouts: string[] }
  | { answer: 'gone' }
  | { answer: 'none' };
