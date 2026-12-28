/**
 * Seed a BlockEditDraft for the "double-click an empty cell → add a break"
 * flow: snap the clicked slot to 15 min and default to a 30-minute span, no
 * lices, no color. Pure — the caller turns the draft into a POST.
 */

import { hoursInMinutes, SLOT_MINUTES, slotToHHMM, snapSlot } from '@myclash/schedule-core';
import type { BlockEditDraft } from './BlockEditPopover';

const DEFAULT_SPAN_SLOTS = 6; // 30 min at SLOT_MINUTES = 5

/**
 * `label` is passed in rather than defaulted here. It used to be the literal
 * 'Break', which the i18n lint rule cannot see inside a pure module — and
 * because the popover pre-fills it, `draft.label` was always truthy, so the
 * translated fallback in `createBreakBlock` never fired. A French organiser
 * got an English bar name every time.
 *
 * `startHour` is the first hour of the grid that was clicked: the slot is counted from it. Clicked on
 * the last rows of the day, the break ends when the day does (`closes`, "HH:MM"): nothing goes after.
 */
export function newBreakDraftFromCell(
  slot: number,
  label: string,
  startHour: number,
  closes: string,
): BlockEditDraft {
  const { endMin } = hoursInMinutes({ start: '00:00', end: closes });
  const lastSlot = Math.floor((endMin - startHour * 60) / SLOT_MINUTES);
  const start = Math.max(0, Math.min(snapSlot(slot), lastSlot - DEFAULT_SPAN_SLOTS));
  return {
    label,
    startHHMM: slotToHHMM(start, startHour),
    endHHMM: slotToHHMM(start + DEFAULT_SPAN_SLOTS, startHour),
    liceIds: [],
    colorHex: '',
    boutLengthMinutes: null,
  };
}
