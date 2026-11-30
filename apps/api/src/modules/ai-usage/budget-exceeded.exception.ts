import { HttpException, HttpStatus } from '@nestjs/common';

export type BudgetScope =
  'organization' | 'platform' | 'organization-key' | 'platform-key' | 'fighter-key';

/**
 * A monthly AI budget refused a call: the spend so far plus this call's estimate would go over it
 * (ruling 1165). Not "the budget is reached": a call can be refused under it. No amount and no id
 * in the sentence. Distinct from SpendCapExceededException (the per-Event cap) but shares the 402
 * status so clients can treat all budget/cap stops uniformly.
 */
export class BudgetExceededException extends HttpException {
  constructor(scope: BudgetScope) {
    super(
      {
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        error: 'Budget exceeded',
        message: SENTENCES[scope],
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}

const KEY_SENTENCE = "This call would go over your key's AI budget.";

const SENTENCES: Record<BudgetScope, string> = {
  'organization-key': KEY_SENTENCE,
  'fighter-key': KEY_SENTENCE,
  'platform-key': KEY_SENTENCE,
  organization: "This call would go over the organisation's AI budget.",
  platform: "This call would go over the platform's AI budget.",
};
