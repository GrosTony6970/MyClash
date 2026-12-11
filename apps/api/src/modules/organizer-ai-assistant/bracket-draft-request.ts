import { BadRequestException } from '@nestjs/common';
import { generateBracketSchema, type GenerateBracketDto } from '../phases/dto/phases.dto';

/** The fields a `generate_bracket` action may carry to the bracket door, in the form's order. */
const BRACKET_FIELDS = ['phaseType', 'qualifyCount', 'bracketSize', 'poolPhaseId'] as const;
type BracketField = (typeof BRACKET_FIELDS)[number];

/** Each field as the bracket form names it. */
const FIELD_WORDS: Record<BracketField, string> = {
  phaseType: 'bracket format',
  qualifyCount: 'qualify count',
  bracketSize: 'bracket size',
  poolPhaseId: 'Pool phase',
};

/**
 * A `generate_bracket` action read with the bracket form's own schema: the request, or the first
 * field the form refuses. The model writes the action, so it can hold what the form refuses: a
 * qualify count of 0 or 1, a size of 8.5. Read by hand, a count of 0 reached Generate as 0 and was
 * refused as "Need at least 2 fighters" with six in.
 *
 * Only these four fields are read: never `discardScoredResults` (ruling 284). A field the model
 * left out or wrote as null is left out, as the form leaves out an empty box. No rule of the form
 * ties two of the four together, so each is checked alone.
 */
function readBracketDraft(
  action: Record<string, unknown>,
): { request: GenerateBracketDto } | { field: BracketField } {
  const fields = Object.fromEntries(
    BRACKET_FIELDS.filter((key) => action[key] !== undefined && action[key] !== null).map((key) => [
      key,
      action[key],
    ]),
  );
  const field = BRACKET_FIELDS.find(
    (key) => key in fields && !generateBracketSchema.shape[key].safeParse(fields[key]).success,
  );
  return field ? { field } : { request: generateBracketSchema.parse(fields) };
}

const sentence = (field: BracketField) =>
  `The ${FIELD_WORDS[field]} in this bracket draft does not fit the bracket form.`;

/** Why a bracket action does not fit the form, for the draft's validation; null when it fits. */
export function bracketDraftFault(action: Record<string, unknown>): string | null {
  const read = readBracketDraft(action);
  return 'field' in read ? sentence(read.field) : null;
}

/**
 * The request a bracket action sends to Generate. A draft that does not fit is refused with the
 * code `bracket_draft_invalid` and the field: the assistant page words it (`applyFailureMessage`).
 */
export function bracketDraftRequest(action: Record<string, unknown>): GenerateBracketDto {
  const read = readBracketDraft(action);
  if ('request' in read) return read.request;
  throw new BadRequestException({
    code: 'bracket_draft_invalid',
    message: sentence(read.field),
    field: read.field,
  });
}
