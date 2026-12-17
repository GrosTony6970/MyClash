import { ConflictException, NotFoundException } from '@nestjs/common';
import { databaseFailed } from '../../common/database-failed';

/**
 * What the Armoury's two database functions raise (migration 0325), as the answers a screen names
 * by `code`. Matched by the error's code and the start of its message: PostgREST passes the
 * message and the code on, not the name of a check. A 23505 is two starts at once on one bout (the
 * links' live key); a 40P01 a deadlock with a bracket write that re-fills bouts in another order:
 * both are "read again". Anything else is a database failure.
 */
type DbError = { code?: string | null; message?: string | null } | null | undefined;

const conflict = (code: string, message: string) => () => new ConflictException({ code, message });

const MOVED = conflict('armoury_call_moved', 'The call has moved: read it again.');
const TAKEN = conflict('armoury_match_has_weapons', 'A bout of the call is in another live call.');

export const ARMOURY_REFUSALS: ReadonlyArray<[code: string, prefix: string, refusal: () => Error]> =
  [
    [
      'P0001',
      'armoury_call_not_found:',
      () => new NotFoundException({ code: 'armoury_call_not_found', message: 'The call is gone.' }),
    ],
    ['23514', 'armoury_off:', conflict('armoury_off', 'This Tournament has no Armoury.')],
    ['23514', 'armoury_call_moved:', MOVED],
    [
      '23514',
      'armoury_match_elsewhere:',
      conflict('armoury_match_elsewhere', 'A bout is not one of this Tournament.'),
    ],
    [
      '23514',
      'armoury_side_unknown:',
      conflict('armoury_side_unknown', 'A bout has a side with no team yet.'),
    ],
    ['23514', 'armoury_match_started:', conflict('armoury_match_started', 'A bout has started.')],
    [
      '23514',
      'armoury_team_twice:',
      conflict('armoury_team_twice', 'One team is in two bouts of the call.'),
    ],
    ['23514', 'armoury_match_has_weapons:', TAKEN],
    [
      '23514',
      'armoury_match_left_call:',
      conflict('armoury_match_left_call', 'A bout is no longer in this call.'),
    ],
    [
      '23514',
      'armoury_seat_not_in_match:',
      conflict('armoury_seat_not_in_match', 'The team is not a side of the bout.'),
    ],
    [
      '23514',
      'armoury_seat_above_size:',
      conflict('armoury_seat_above_size', 'The number is not one of the team.'),
    ],
    ['23514', 'armoury_face:', conflict('armoury_face', 'A face is outside the dice.')],
    [
      '23514',
      'armoury_fix_unknown_roll:',
      conflict('armoury_fix_unknown_roll', 'No initiative of this Fighter has that number.'),
    ],
    [
      '23514',
      'armoury_weapon_unknown:',
      conflict('armoury_weapon_unknown', 'The weapon is not in the Armoury.'),
    ],
    [
      '23514',
      'armoury_exchange_needs_two:',
      conflict('armoury_exchange_needs_two', 'Both Fighters need a weapon to exchange.'),
    ],
    [
      '23514',
      'armoury_faces_spent:',
      conflict('armoury_faces_spent', 'The dice gave no weapon: roll again.'),
    ],
    ['23514', 'armoury_kind:', conflict('armoury_kind', 'No such roll.')],
    [
      '23514',
      'armoury_seat_count:',
      conflict('armoury_seat_count', 'Not the Fighters this roll takes.'),
    ],
    ['23505', '', TAKEN],
    ['40P01', '', MOVED],
  ];

/** The answer to a refused call of `fn`: its own refusal, else a database failure. */
export function armouryRefused(fn: string, error: NonNullable<DbError>): Error {
  const own = ARMOURY_REFUSALS.find(
    ([code, prefix]) => error.code === code && error.message?.startsWith(prefix) === true,
  );
  return own ? own[2]() : databaseFailed(`the call of ${fn}`, error);
}

/** Is `error` the database's "the faces gave no weapon"? The service retries it once. */
export const facesSpent = (error: DbError): boolean =>
  error?.code === '23514' && error.message?.startsWith('armoury_faces_spent:') === true;
