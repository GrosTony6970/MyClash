import type { SuggestConfig } from '@myclash/types';

/** What every box of the planner's sheet shares: its look, and when the sheet may be saved. */

/** The whole sheet after one box changed, and whether that box passes its own check. */
export type SheetEdit = (next: SuggestConfig, valid: boolean) => void;

/** HH:MM with a real hour and minute, as the API asks (which takes 24:00 too). */
export const TIME_PATTERN = '^([01][0-9]|2[0-3]):[0-5][0-9]$';
export const BOX_CLASS =
  'w-full min-w-0 border border-border rounded-md px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-accent invalid:border-danger';

/**
 * Every box on the sheet passes its own check (pattern, min, step, required).
 * A save sends the whole sheet, so one half-typed box would have it refused.
 * Nothing saves until that box is fixed, and `invalid:` outlines it meanwhile.
 */
export function sheetValid(box: HTMLInputElement): boolean {
  return box.form?.checkValidity() === true;
}
