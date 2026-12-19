import { containsUuidShape } from '../../common/uuid-shape';

/** A text value, or undefined for anything else and for an empty one. */
export const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/**
 * A text value the model wrote, shown as written. One that holds a uuid shape anywhere is
 * absent (`Sabre Open 3f2a…` included): whatever it is, it would put an id in the names. The
 * draft words of every kind say a stored text through it (`readable-draft.ts`, `lice-actions.ts`).
 */
export const plainText = (value: unknown): string | undefined =>
  containsUuidShape(value) ? undefined : text(value);
