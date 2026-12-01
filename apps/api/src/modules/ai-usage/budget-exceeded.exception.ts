import { HttpException, HttpStatus } from '@nestjs/common';
import { AI_BUDGET_EXCEEDED_CODE, type AiBudgetLimit } from '@myclash/types/ai-budget-exceeded';

export type BudgetScope =
  'organization' | 'platform' | 'organization-key' | 'platform-key' | 'fighter-key';

/**
 * A monthly AI budget refused a call: the spend so far plus this call's estimate would go over it
 * (ruling 1165). Not "the budget is reached": a call can be refused under it. No amount and no id
 * in the sentence. It shares the 402, the code `ai_budget_exceeded` and `details.limit` with
 * SpendCapExceededException (the per-Event cap), so every screen says which limit refused, in its
 * reader's language (rulings 1172, 1173).
 */
export class BudgetExceededException extends HttpException {
  constructor(scope: BudgetScope) {
    super(aiBudgetRefusal(LIMITS[scope]), HttpStatus.PAYMENT_REQUIRED);
  }
}

const LIMITS: Record<BudgetScope, AiBudgetLimit> = {
  'organization-key': 'key',
  'fighter-key': 'key',
  'platform-key': 'key',
  organization: 'organization',
  platform: 'platform',
};

/** The English of each limit; a screen says its own words, found by `code` and `limit`. */
const SENTENCES: Record<AiBudgetLimit, string> = {
  key: "This call would go over your key's AI budget.",
  organization: "This call would go over the organisation's AI budget.",
  platform: "This call would go over the platform's AI budget.",
  event: "This call would go over this Event's AI cap.",
};

/** The body of `failure` when it is a refusal by any AI spending limit, found by its code. */
export function aiBudgetRefusalOf(failure: unknown): { limit?: unknown } | null {
  if (!(failure instanceof HttpException)) return null;
  const body = failure.getResponse() as { code?: unknown; limit?: unknown } | string;
  return typeof body === 'object' && body.code === AI_BUDGET_EXCEEDED_CODE ? body : null;
}

/** The refusal's body: the filter passes `code` on and `limit` under `details`. */
export function aiBudgetRefusal(limit: AiBudgetLimit) {
  return {
    statusCode: HttpStatus.PAYMENT_REQUIRED,
    error: limit === 'event' ? 'Spend cap exceeded' : 'Budget exceeded',
    code: AI_BUDGET_EXCEEDED_CODE,
    message: SENTENCES[limit],
    limit,
  };
}
