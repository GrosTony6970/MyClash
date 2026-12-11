import { BadRequestException } from '@nestjs/common';
import { generatePoolsSchema } from '../phases/dto/phases.dto';

/** The numbers a `generate_pools` action may carry to the Pool door, in the form's order. */
const POOL_NUMBERS = ['poolCount', 'targetSize', 'seed'] as const;
type PoolNumber = (typeof POOL_NUMBERS)[number];
type PoolNumbers = Partial<Record<PoolNumber, number>>;

/** Each number as the Pools form names it. */
const FIELD_WORDS: Record<PoolNumber, string> = {
  poolCount: 'number of Pools',
  targetSize: 'Pool size',
  seed: 'draw number',
};

/** The numbers' rules, the HTTP route's own (`generatePoolsSchema`): whole, and in range. */
const numbersSchema = generatePoolsSchema.pick({ poolCount: true, targetSize: true, seed: true });

/**
 * The numbers of a `generate_pools` action read with the Pools route's own schema: the numbers,
 * or the first one the form refuses. The model writes the action, so it can hold what the form
 * refuses: 0 Pools, Pools of 8.5. Read by hand, both reached the Pool door, which the HTTP route
 * never lets them reach.
 *
 * Only these three are read here: the switches and the team spread keep their own readers
 * (`teamSpreadFields`), and `discardScoredResults` is never read (ruling 284). A number the model
 * left out or wrote as null is left out, as the form leaves out an empty box.
 */
function readPoolNumbers(
  action: Record<string, unknown>,
): { numbers: PoolNumbers } | { field: PoolNumber } {
  const fields = Object.fromEntries(
    POOL_NUMBERS.filter((key) => action[key] !== undefined && action[key] !== null).map((key) => [
      key,
      action[key],
    ]),
  );
  const field = POOL_NUMBERS.find(
    (key) => key in fields && !numbersSchema.shape[key].safeParse(fields[key]).success,
  );
  return field ? { field } : { numbers: numbersSchema.parse(fields) };
}

const sentence = (field: PoolNumber) =>
  `The ${FIELD_WORDS[field]} in this Pools draft does not fit the Pools form.`;

/** Why a Pools action does not fit the form, for the draft's validation; null when it fits. */
export function poolsDraftFault(action: Record<string, unknown>): string | null {
  const read = readPoolNumbers(action);
  return 'field' in read ? sentence(read.field) : null;
}

/**
 * The numbers a Pools action sends to Generate. A draft that does not fit is refused with the
 * code `pools_draft_invalid` and the field: the assistant page words it (`applyFailureMessage`).
 */
export function poolsDraftNumbers(action: Record<string, unknown>): PoolNumbers {
  const read = readPoolNumbers(action);
  if ('numbers' in read) return read.numbers;
  throw new BadRequestException({
    code: 'pools_draft_invalid',
    message: sentence(read.field),
    field: read.field,
  });
}
