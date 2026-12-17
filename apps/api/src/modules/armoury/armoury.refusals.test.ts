import { describe, expect, it } from 'vitest';
import { problemOf } from '../../common/api-exception.filter';
import { armouryRefused } from './armoury-refusals';

/**
 * Every refusal of the Armoury's two database functions (migration 0325), as the screen reads it:
 * its status and its `code` (armoury plan, Task 3.3).
 */
const CASES: [code: string, message: string, status: number, answer: string][] = [
  ['P0001', 'armoury_call_not_found: the call is gone', 404, 'armoury_call_not_found'],
  ['23514', 'armoury_off: the Tournament has no Armoury', 409, 'armoury_off'],
  ['23514', 'armoury_call_moved: the call has moved, read again', 409, 'armoury_call_moved'],
  ['23514', 'armoury_match_elsewhere: …', 409, 'armoury_match_elsewhere'],
  ['23514', 'armoury_side_unknown: …', 409, 'armoury_side_unknown'],
  ['23514', 'armoury_match_started: …', 409, 'armoury_match_started'],
  ['23514', 'armoury_team_twice: …', 409, 'armoury_team_twice'],
  ['23514', 'armoury_match_has_weapons: …', 409, 'armoury_match_has_weapons'],
  ['23514', 'armoury_match_left_call: …', 409, 'armoury_match_left_call'],
  ['23514', 'armoury_seat_not_in_match: …', 409, 'armoury_seat_not_in_match'],
  ['23514', 'armoury_seat_above_size: …', 409, 'armoury_seat_above_size'],
  ['23514', 'armoury_face: …', 409, 'armoury_face'],
  ['23514', 'armoury_fix_unknown_roll: …', 409, 'armoury_fix_unknown_roll'],
  ['23514', 'armoury_weapon_unknown: …', 409, 'armoury_weapon_unknown'],
  ['23514', 'armoury_exchange_needs_two: …', 409, 'armoury_exchange_needs_two'],
  ['23514', 'armoury_faces_spent: …', 409, 'armoury_faces_spent'],
  ['23514', 'armoury_kind: …', 409, 'armoury_kind'],
  ['23514', 'armoury_seat_count: …', 409, 'armoury_seat_count'],
  [
    '23505',
    'duplicate key value violates unique constraint "armoury_call_matches_live_key"',
    409,
    'armoury_match_has_weapons',
  ],
  ['40P01', 'deadlock detected', 409, 'armoury_call_moved'],
];

describe('armouryRefused', () => {
  it.each(CASES)('%s %s → %i %s', (code, message, status, answer) => {
    const { statusCode, code: said } = problemOf(armouryRefused('armoury_roll', { code, message }));
    expect({ statusCode, code: said }).toEqual({ statusCode: status, code: answer });
  });

  it("is `databaseFailed`'s answer for anything else, never one of the Armoury's", () => {
    const { statusCode, code } = problemOf(
      armouryRefused('armoury_roll', { code: '23514', message: 'orders_incomplete: …' }),
    );
    expect({ statusCode, code }).toEqual({ statusCode: 400, code: 'database_refused' });
  });
});
