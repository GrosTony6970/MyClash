/**
 * The series of duels at the API's writes (slice 6 plan, call 20): the 400 of a format that cannot
 * play one. The refusal itself is `duelsRefusal` (`@myclash/types/team-duels`). It is asked for
 * every Tournament's settings write (`mergedSettings`), whatever its kind: an individual
 * Tournament is refused the key itself. Its codes are worded on the organiser's screens in 6b.
 */
import { BadRequestException } from '@nestjs/common';
import { duelsRefusal, type DuelsFormat, type DuelsRefusal } from '@myclash/types/team-duels';
import type { EntrantKind } from './tournament-kind';

const REFUSED: Record<DuelsRefusal['code'], string> = {
  duels_with_best_of: 'A series of duels cannot be used with best-of above 1 in any phase.',
  duels_on_individual: 'A series of duels can only be used by a team Tournament.',
};

/** Throws 400, named by the refusal's code, when `format`'s series of duels cannot be played. */
export function assertDuelsPlayable(format: DuelsFormat, entrant: EntrantKind): void {
  const refusal = duelsRefusal(format, entrant);
  if (!refusal) return;
  throw new BadRequestException({ code: refusal.code, message: REFUSED[refusal.code] });
}

/**
 * A change of kind writes the kind columns, never the format (`kindColumnsOfSave`), so the format
 * the save leaves (`settings`, the `ruleset_config` it writes or the stored one) is judged against
 * the new kind: a team Tournament that stores duels is refused the switch to individual
 * (`duels_on_individual`) until the organiser removes them. A save that keeps the kind is not
 * asked here.
 */
export function assertKindSwitchPlayable(
  storedKind: unknown,
  body: { entrantKind?: EntrantKind },
  settings: unknown,
): void {
  if (body.entrantKind === undefined || body.entrantKind === storedKind) return;
  const format = (settings as { matchFormat?: DuelsFormat } | null)?.matchFormat;
  assertDuelsPlayable(format ?? {}, body.entrantKind);
}
