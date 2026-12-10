/**
 * A number's weapon label after its seat (slice 7c; rulings 1317, 1334; Call 62): the stored name
 * as it is, quiet. The one look of a label on web-admin. Nothing for a number with none.
 */
export function SeatWeapon({ name }: { name: string | null }) {
  if (!name) return null;
  return (
    <span className="text-xs text-foreground-secondary" data-testid="seat-weapon">
      {name}
    </span>
  );
}
