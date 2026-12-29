/**
 * A bracket the generator refuses, by a code and its numbers: the screens say it in the reader's
 * language (`apps/web-admin/src/lib/bracket-size-refusal.ts`). The message is the engine's own.
 */
export class BracketDoesNotFit extends Error {
  constructor(
    readonly code:
      | 'bracket_below_entrants'
      | 'bracket_double_not_full'
      | 'bracket_second_chance_small'
      | 'bracket_too_big',
    readonly numbers: Readonly<Record<string, number>>,
    message: string,
  ) {
    super(message);
    this.name = 'BracketDoesNotFit';
  }

  /** The body of the API's refusal. */
  body() {
    return { code: this.code, message: this.message, ...this.numbers };
  }
}
