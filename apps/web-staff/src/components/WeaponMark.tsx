/**
 * The one look of a weapon label on the pad (slice 7c, Call 65): the stored name as it is (a name
 * is data, not a word), quiet as a Reserve's mark unless its entry is the pick. A fixed column, as
 * wide as the blind Order's "Number N", on every line of a side whose list holds a label
 * (`column`, `weaponMarkOf`): empty for a number with none, so the selects after it line up;
 * nothing on a side with no label. A long name wraps inside the column, whole on screen: a touch
 * tablet cannot hover to read a cut one.
 */
export function WeaponMark({
  weapon,
  column,
  selected = false,
}: {
  weapon: string | null;
  column: boolean;
  selected?: boolean;
}) {
  if (weapon === null) return column ? <span aria-hidden className="w-28 shrink-0" /> : null;
  return (
    <span
      data-testid="pad-weapon"
      className={`w-28 shrink-0 break-words text-sm${selected ? '' : ' text-foreground-secondary'}`}
    >
      {weapon}
    </span>
  );
}
