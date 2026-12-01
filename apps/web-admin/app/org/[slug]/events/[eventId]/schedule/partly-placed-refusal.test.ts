import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { partlyPlacedRefusal } from './partly-placed-refusal';
import { refusalText, ScheduleMutationError } from './schedule-mutations';

const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));

const refused = (
  details: Record<string, unknown> | null,
  code = 'database_refused',
): ApiFailure => ({
  kind: 'http',
  status: 400,
  detail: 'An English sentence.',
  code,
  details,
  validationErrors: null,
});
const PARTLY = refused({ applied: 1, total: 3 });

describe('a batch of placements that landed in part', () => {
  it('says how many landed, in the reader’s language', () => {
    expect(partlyPlacedRefusal(PARTLY, en)).toBe(
      '1 of 3 fights were saved in their place. The database refused the rest: check the schedule, then place them again.',
    );
    expect(partlyPlacedRefusal(PARTLY, fr)).toBe(
      '1 combat(s) sur 3 enregistré(s) à leur place. La base de données a refusé le reste : vérifiez le planning, puis replacez-les.',
    );
  });

  it('is said by the planner too', () => {
    const err = new ScheduleMutationError('refused', '/x', PARTLY);
    expect(refusalText(err, en, 'fallback')).toContain('1 of 3 fights');
  });

  it('is nothing for another failure, or for a batch where none landed', () => {
    expect(partlyPlacedRefusal(refused({ applied: 0, total: 3 }), en)).toBeNull();
    expect(partlyPlacedRefusal(refused(null), en)).toBeNull();
    expect(partlyPlacedRefusal(refused({ applied: '1', total: 3 }), en)).toBeNull();
    expect(partlyPlacedRefusal(refused({ applied: 1, total: 3 }, 'other'), en)).toBeNull();
    expect(partlyPlacedRefusal({ kind: 'network' } as ApiFailure, en)).toBeNull();
  });
});
