import { describe, expect, it } from 'vitest';
import { withReplacedForfeits } from './archive-replaced-forfeits';

/** An archive made before 0295: its CHECK refuses a record that names its reserve and is open. */
const RESTORED_AT = '2026-12-01T12:00:00.000Z';
const UPDATED_AT = '2026-11-01T10:00:00.000Z';

describe('the forfeits a reserve closed, restored', () => {
  it.each([
    ['names its reserve', { replacement_registration_id: 'chloe' }, UPDATED_AT],
    [
      'names its reserve, no time',
      { replacement_registration_id: 'chloe', updated_at: null },
      RESTORED_AT,
    ],
    ['names none', { replacement_registration_id: null }, undefined],
    ['names none, by its key alone', {}, undefined],
    [
      'of a newer archive',
      { replacement_registration_id: 'chloe', replaced_at: '2026-11-02T10:00:00.000Z' },
      '2026-11-02T10:00:00.000Z',
    ],
    ['of a newer archive, its reserve gone', { replaced_at: UPDATED_AT }, UPDATED_AT],
  ])('a record that %s', (_, over, replacedAt) => {
    const row = { id: 'f1', updated_at: UPDATED_AT, ...over };

    const { matchForfeits } = withReplacedForfeits({ matchForfeits: [row] }, RESTORED_AT);

    expect(matchForfeits).toEqual([
      replacedAt === undefined ? row : { ...row, replaced_at: replacedAt },
    ]);
  });
});
