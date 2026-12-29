/**
 * What a programme-bar edit sends, and in what order.
 *
 * The popover CASCADES on purpose where dragging the bar's top edge does not:
 * typing a new start here means "the rest of the day moves with it", while
 * dragging the top edge means "this bar gets shorter". Two gestures, two
 * intents, kept apart deliberately.
 *
 * The trap is that `/move` keeps the bar's length when it is sent a start
 * alone: the end the operator was looking at as they saved would change. So a
 * start change always sends the end of the form with it. One request, not a
 * move and then a resize: the move alone would carry a bar 20:00-24:00 past
 * midnight on its way to 21:00-24:00, and be refused.
 *
 * Pure: no React, no I/O — the caller turns each step into a request.
 */

export interface BarState {
  /** The name shown, in the reader's language. */
  label: string;
  /** The name as stored: typed, or null (named at display, ruling 85). */
  storedLabel: string | null;
  startTime: string;
  endTime: string;
  colorHex: string | null;
}

export interface BarDraft {
  label: string;
  startHHMM: string;
  endHHMM: string;
  /** '' means "no colour picked" → the kind's default. */
  colorHex: string;
}

export type BreakEditStep =
  | { kind: 'label'; label: string | null; colorHex: string | null }
  | { kind: 'move'; newStartTime: string; newEndTime: string }
  | { kind: 'resize'; newEndTime: string };

export function breakEditSteps(current: BarState, draft: BarDraft): BreakEditStep[] {
  const steps: BreakEditStep[] = [];
  const draftColor = draft.colorHex || null;

  if (draft.label !== current.label || draftColor !== current.colorHex) {
    // A name not edited is sent as stored: the shown one is in this reader's language, and saved
    // it would name the bar in that language for every reader (ruling 85). Emptied: no typed name.
    const label =
      draft.label === current.label ? current.storedLabel : draft.label.trim() ? draft.label : null;
    steps.push({ kind: 'label', label, colorHex: draftColor });
  }

  if (draft.startHHMM !== current.startTime) {
    steps.push({ kind: 'move', newStartTime: draft.startHHMM, newEndTime: draft.endHHMM });
  } else if (draft.endHHMM !== current.endTime) {
    steps.push({ kind: 'resize', newEndTime: draft.endHHMM });
  }

  return steps;
}
