import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * An Event's AI cap refused a call: the Event's spend plus this call's estimate would go over it
 * (ruling 1165). No amount and no id in the sentence.
 */
export class SpendCapExceededException extends HttpException {
  constructor() {
    super(
      {
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        error: 'Spend cap exceeded',
        message: "This call would go over this Event's AI cap.",
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
