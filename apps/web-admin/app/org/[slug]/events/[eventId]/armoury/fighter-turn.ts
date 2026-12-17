import {
  nextTieRollers,
  queueOf,
  rackIsEmpty,
  rackOf,
  type ArmouryCallView,
  type CallSeat,
  type RackLine,
} from '@myclash/types/armoury';

/** Whose turn it is at the armoury, and for what (spec "An Armoury call"). */
export type Turn =
  { step: 'initiative'; seat: CallSeat } | { step: 'weapon'; seat: CallSeat } | { step: 'done' };

/** The rack of a call now: its stock less the weapons its Fighters hold. */
export function rackNow(call: ArmouryCallView): RackLine[] {
  return rackOf(
    call.stock,
    call.seats.flatMap((s) => (s.weapon ? [s.weapon] : [])),
  );
}

/**
 * The next roll of a call, read from the call alone, so a page read again in the middle of
 * "Fighter by Fighter" comes back on the same Fighter (Review Focus 5). The initiative goes in
 * team order (`order`), then each tie that stands, its shortest lists first (plan point 4); the
 * weapons go in queue order while the rack holds one (rulings 1407-1408, spec call 7).
 */
export function turnOf(call: ArmouryCallView): Turn {
  const unrolled = [...call.seats]
    .sort((a, b) => a.order - b.order)
    .find((s) => s.initiative.length === 0);
  const roller = unrolled ?? nextTieRollers(call.seats)[0];
  if (roller) return { step: 'initiative', seat: roller };
  const waiting = queueOf(call.seats).find((s) => s.weapon === null);
  if (waiting && !rackIsEmpty(rackNow(call))) return { step: 'weapon', seat: waiting };
  return { step: 'done' };
}
