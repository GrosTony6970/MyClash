/**
 * Can this bout be presented on the big screen now, and at which step is it (rulings 1823, 1828)?
 *
 * Which bouts a setting holds is `@myclash/types/presentation`'s. This adds what the bout's row says:
 * a bout that waits for a Fighter has nobody to present, and a locked one is closed to the table.
 * Every read of the API that says "presentable" asks here, so the pad and the TV cannot disagree.
 *
 * Plain functions over a row, with no Nest provider: the staff and the matches modules read them.
 */
import {
  canBePresented,
  isBronzeBout,
  presentationStepOf,
  type BoutPlace,
} from '@myclash/types/presentation';
import { sidesOf } from '../matches/bout-sides';

type Row = Record<string, unknown>;

export interface PresentableInput {
  /** `tournaments.presentation_from`. */
  from: unknown;
  place: BoutPlace;
  /** Both sides are known. */
  sides: boolean;
  locked: boolean;
}

export function presentableBoutOf({ from, place, sides, locked }: PresentableInput) {
  return {
    presentable: sides && !locked && canBePresented(from, place),
    bronze: isBronzeBout(place),
  };
}

/**
 * The question's input, from a `matches` row read with its side columns, `locked_at`,
 * `phases(type,config_json,tournaments(presentation_from))` and `bracket_slots(round,position)`.
 */
export function presentableInputOf(row: Row): PresentableInput {
  const phase = row['phases'] as {
    type?: string | null;
    config_json?: Row | null;
    tournaments?: { presentation_from?: unknown } | null;
  } | null;
  const slot = row['bracket_slots'] as { round?: number; position?: number } | null;
  const { red, blue } = sidesOf(row);
  return {
    from: phase?.tournaments?.presentation_from,
    place: {
      phaseType: phase?.type ?? null,
      round: slot?.round ?? null,
      position: slot?.position ?? null,
      config: phase?.config_json ?? null,
    },
    sides: red !== null && blue !== null,
    locked: Boolean(row['locked_at']),
  };
}

/**
 * What the TV is told. A bout that cannot be presented has no step, whatever its row holds: the
 * organiser may have turned the setting off while the final was on the screen.
 */
export function displayPresentationOf(row: Row) {
  const { presentable, bronze } = presentableBoutOf(presentableInputOf(row));
  return {
    presentable,
    presentationStep: presentable ? presentationStepOf(row['presentation_step']) : null,
    bronzeBout: bronze,
  };
}
