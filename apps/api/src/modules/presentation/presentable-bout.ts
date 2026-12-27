/**
 * Can this bout be presented on the big screen now, and at which step is it (rulings 1823, 1828)?
 *
 * Which bouts a setting holds is `@myclash/types/presentation`'s. This adds what the bout's row says:
 * a bout that waits for a Fighter has nobody to present, and a locked one is closed to the table. So is
 * every bout of an Event that is over: "Stop" is refused there, and a TV must not stay in a presentation
 * that nobody can end.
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
import { isOver } from '../../common/live-status';
import { sidesOf } from '../matches/bout-sides';

type Row = Record<string, unknown>;

export interface PresentableInput {
  /** `tournaments.presentation_from`. */
  from: unknown;
  place: BoutPlace;
  /** Both sides are known. */
  sides: boolean;
  locked: boolean;
  /** Its Event is completed or archived. */
  over: boolean;
}

export function presentableBoutOf({ from, place, sides, locked, over }: PresentableInput) {
  return {
    presentable: sides && !locked && !over && canBePresented(from, place),
    bronze: isBronzeBout(place),
  };
}

/** The columns of a `matches` row that the question reads, for a read that asks nothing else. */
export const PRESENTABLE_SELECT =
  'locked_at,red_registration_id,blue_registration_id,red_team_id,blue_team_id,phases!inner(type,config_json,tournaments!inner(presentation_from,events!inner(status))),bracket_slots(round,position)';

/** The question's input, from a `matches` row read with the columns of `PRESENTABLE_SELECT`. */
export function presentableInputOf(row: Row): PresentableInput {
  const phase = row['phases'] as {
    type?: string | null;
    config_json?: Row | null;
    tournaments?: { presentation_from?: unknown; events?: { status?: unknown } | null } | null;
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
    over: isOver(phase?.tournaments?.events?.status),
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
