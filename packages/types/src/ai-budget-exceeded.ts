/**
 * The `code` of the 402 the API answers when an AI spending limit refuses a call: the spend so far
 * plus this call's estimate would go over it (rulings 1165, 1172, 1173). One code for the four
 * limits; `details.limit` says which, because different people can raise each: the key's owner,
 * an organisation admin, a super admin, the Event's organiser. The refusal carries no amount and
 * no id.
 *
 * `failureMessage` (`packages/api-client/src/failure-message.ts`) compares the literal and says it
 * in the reader's language, and the organiser chat's note does the same, so a change of either
 * value is a change there too.
 */
export const AI_BUDGET_EXCEEDED_CODE = 'ai_budget_exceeded';

/** Which limit refused the call, in the refusal's `details.limit`. */
export type AiBudgetLimit = 'key' | 'organization' | 'platform' | 'event';
