import { HttpException, HttpStatus } from '@nestjs/common';
import { aiBudgetRefusal } from './budget-exceeded.exception';

/**
 * An Event's AI cap refused a call: the Event's spend plus this call's estimate would go over it
 * (ruling 1165). The same code as every AI spending refusal, with `details.limit` `event` (rulings
 * 1172, 1173). No amount and no id in the sentence.
 */
export class SpendCapExceededException extends HttpException {
  constructor() {
    super(aiBudgetRefusal('event'), HttpStatus.PAYMENT_REQUIRED);
  }
}
