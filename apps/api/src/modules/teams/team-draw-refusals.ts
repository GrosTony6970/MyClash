import { BadRequestException, ConflictException } from '@nestjs/common';
import { entrantKindMismatch } from '../../common/entrant-kind-refusal';
import { memberRefusal, teamMembersRefusal, type MembersSave } from './team-member-refusals';

/**
 * The refusals of Team draw (slice 5), in the convention of the members write's
 * (`team-member-refusals.ts`): a 409 by its stable `reason`, a 400 by its `code`, each with an English
 * `message` for a log.
 */

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
/** 0281's unique indexes on a team's name and slug in its Tournament. */
const NAME_OR_SLUG_KEY = /teams_tournament_(name|slug)_key/;

type DbError = { code?: string | null; message?: string | null; details?: string | null };

/** The people ticked make no team of the Tournament's size. */
export function teamDrawTooFew(ticked: number, size: number): BadRequestException {
  return new BadRequestException({
    code: 'team_draw_too_few',
    message: 'The people ticked make no whole team.',
    ticked,
    size,
  });
}

/** The Pools or the bracket hold a team already. */
export function teamDrawDrawn(): ConflictException {
  return new ConflictException({
    reason: 'team_draw_drawn',
    message: 'The Pools or the bracket of this Tournament are drawn: no Team draw now.',
  });
}

/** The teams the people make do not fit beside the teams still in. */
export function teamDrawFull(params: Record<string, number>): ConflictException {
  return new ConflictException({
    reason: 'team_draw_full',
    message: 'The drawn teams do not fit under the Tournament cap.',
    params,
  });
}

/**
 * Some of the people ticked are on a team already. `params` names the first, as a members save's refusal
 * does (the Teams tab says it), and everybody in `people`.
 */
export function teamDrawSeated(
  people: ReadonlyArray<{ personName: string; teamName: string }>,
): ConflictException {
  return memberRefusal('team_member_elsewhere', { ...people[0]!, people });
}

/** The order by rating needs a weapon of the catalog. */
export function teamDrawNoWeapon(): ConflictException {
  return new ConflictException({
    reason: 'team_draw_no_weapon',
    message:
      'This Tournament has no weapon to read ratings of: draw at random, or give it a weapon.',
  });
}

/** The order by rating needs the ratings: in name order it would not be that order. */
export function teamDrawRatingsNotRead(): ConflictException {
  return new ConflictException({
    reason: 'team_draw_ratings_not_read',
    message: 'HEMA Ratings could not be read: draw at random, or try again later.',
  });
}

/** Two draws at once: one lost a name or a slug "Team N" to the other. The draw reads again. */
export function isDrawNameTaken(error: DbError): boolean {
  return error.code === UNIQUE_VIOLATION && NAME_OR_SLUG_KEY.test(error.message ?? '');
}

/** 0326's `detail`: a JSON object of numbers; anything else names nothing. */
function countsOf(details: string | null | undefined): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(details ?? '');
    if (parsed === null || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
  } catch {
    return {};
  }
}

/**
 * What a refused `draw_teams` answers. Its own refusals by their prefix: the Pools or the bracket
 * drawn, the cap (with its counts), a Tournament of the other kind. A name taken again after the
 * one retry is the create's 409 `team_name_taken`. Every other refusal is the roster write's, worded
 * as a members save words it, naming no team: the draw's teams were rolled back.
 */
export async function teamDrawRefusal(
  save: Omit<MembersSave, 'teamId'>,
  error: DbError,
): Promise<Error> {
  const startsWith = (prefix: string) =>
    error.code === CHECK_VIOLATION && Boolean(error.message?.startsWith(`${prefix}:`));
  if (startsWith('team_draw_drawn')) {
    return teamDrawDrawn();
  }
  if (startsWith('team_draw_full')) return teamDrawFull(countsOf(error.details));
  if (startsWith('team_draw_not_team')) return entrantKindMismatch();
  // A name or a slug lost again after the one retry: said as a name taken, as a create's.
  if (isDrawNameTaken(error)) {
    return new ConflictException({
      reason: 'team_name_taken',
      message: 'Another team of this Tournament took this name at the same moment.',
    });
  }
  return teamMembersRefusal({ ...save, teamId: null }, error);
}
