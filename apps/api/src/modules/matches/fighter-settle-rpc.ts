import { ConflictException, NotFoundException } from '@nestjs/common';
import { COUNTED_FORFEIT_REASONS } from '@myclash/rulesets';
import type { ForfeitRulesInForce } from '@myclash/types/forfeit-rules';
import { blackCardEffectOf } from '../penalties/card-rules-pin';

/** The code of a hand change refused because the entry changed since the door read it. */
export const ENTRY_STATUS_CHANGED = 'entry_status_changed';

/** The refusal of a hand change whose entry changed since its door read it. */
export function isEntryStatusChanged(error: unknown): boolean {
  if (!(error instanceof ConflictException)) return false;
  const body = error.getResponse();
  return typeof body === 'object' && (body as { code?: unknown }).code === ENTRY_STATUS_CHANGED;
}

/** What the database reads of the rules in force (0240's `p_rules`). */
export function settleRules(rules: ForfeitRulesInForce) {
  return {
    disqualifyAfter: rules.disqualifyAfter === 'off' ? null : rules.disqualifyAfter,
    firstCardOut: blackCardEffectOf(rules, 'black_card_1') === 'tournament',
    secondCardOut: blackCardEffectOf(rules, 'black_card_2') === 'tournament',
    countedReasons: [...COUNTED_FORFEIT_REASONS],
  };
}

export function refusalOf(
  error: { code?: string; message: string },
  registrationId: string,
): Error {
  if (error.code === 'P0001' && error.message.includes(ENTRY_STATUS_CHANGED)) {
    return new ConflictException({
      message: 'This entry changed since it was read: read it again',
      code: ENTRY_STATUS_CHANGED,
    });
  }
  if (error.code === 'P0002')
    return new NotFoundException(`Registration ${registrationId} not found`);
  // A server error, never a 400: the cause is written, and the pad re-sends on a 5xx only.
  return new Error(
    `The status of registration ${registrationId} was not settled: ${error.message}`,
  );
}
