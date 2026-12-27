/**
 * The series of duels at the API's writes (slice 6 plan, call 20): the 400 of a format that cannot
 * play one. The refusal itself is `duelsRefusal` (`@myclash/types/team-duels`). It is asked for
 * every Tournament's settings write (`mergedSettings`), whatever its kind: an individual
 * Tournament is refused the key itself. Its codes are worded on the organiser's screens in 6b.
 */
import { BadRequestException } from '@nestjs/common';
import { TeamDuelsSchema } from '@myclash/rulesets';
import {
  levelChainsFault,
  type LevelChainFault,
  type LevelChainsFormat,
} from '@myclash/types/level-chains';
import { duelsRefusal, type DuelsFormat, type DuelsRefusal } from '@myclash/types/team-duels';
import { changedSinceRead } from './audited-rules-write';
import { objectOr } from './swap-rule';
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

const LEVEL_REFUSED: Record<LevelChainFault, string> = {
  ends_in_extra_time: 'The last step of a level bout must be a draw or sudden death.',
  level_step_after_draw: 'A draw ends the bout: no step can come after it.',
  level_bracket_draw: 'A bracket bout needs a winner: its level steps cannot record a draw.',
};

/**
 * Throws 400, named by the fault, when a level-at-time chain of `format` cannot be played. Asked on
 * the merged format, with its series of duels: only there may a bracket's chain record a draw.
 */
export function assertLevelChainsPlayable(format: LevelChainsFormat): void {
  const code = levelChainsFault(format);
  if (code) throw new BadRequestException({ code, message: LEVEL_REFUSED[code] });
}

/**
 * A part of a series sent onto a format that holds none (B11b review, minor 3). A settings tab read
 * a series, another tab turned it off, and the first sends the one phase it changed: the merge
 * would leave a part of a series, which the engine refuses in its own English. It is the stale
 * read it is, `rules_changed_since_read` (409), which the screen words ("Reload the page and check
 * them again"). An individual Tournament holds no series to have read: any series sent to it, a
 * part or a whole, is refused for its kind here (`duels_on_individual`, 400), before the engine's
 * parse could word a part in its own English, and never as a stale read.
 *
 * A whole series sent onto none (the switch turned on) is taken, and so is the reverse race
 * (closing review of 6b, part 2 M2; named, not caught): tab A reads duels on, tab B turns them off,
 * tab A changes all three counts and sends the whole series, and duels are back on without a word.
 * Before the first bout a settings save is not audited and carries no read stamp (`expected` rides
 * only on `dto.audit`, `assertReadAsExpected`), so nothing here can tell that save from the switch
 * turned on. The screen sends only the phases that changed (correction 21): it happens only when
 * all three counts change at once.
 */
export function assertSeriesHeld(
  storedFormat: unknown,
  sentFormat: unknown,
  entrant: EntrantKind,
): void {
  const sent = objectOr(sentFormat)['teamDuels'];
  if (sent === undefined || sent === null) return;
  if (entrant === 'individual') {
    return assertDuelsPlayable({ teamDuels: sent } as DuelsFormat, entrant);
  }
  const held = objectOr(storedFormat)['teamDuels'];
  if (held !== undefined && held !== null) return;
  if (TeamDuelsSchema.safeParse(sent).success) return;
  throw changedSinceRead();
}

/**
 * A change of kind writes the kind columns, never the match format in `ruleset_config`
 * (`kindColumnsOfSave`; the Tournament's own `format_json` is another thing), so the match format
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
