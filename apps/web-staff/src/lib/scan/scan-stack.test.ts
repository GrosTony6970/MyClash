import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import type { RosterEntry } from '../useDesk';
import { EMPTY_STACK, refused, scanned, undoFailed, undoing, undone } from './scan-stack';

const person = (personId: string) => ({ personId, givenName: personId }) as RosterEntry;
const FAILURE = { ok: false, kind: 'network' } as unknown as ApiFailure;

const undoOf = (stack: typeof EMPTY_STACK) =>
  stack.outcomes.map((row) => [row.id, row.kind === 'ok' ? row.undo : row.reason]);

describe('the stack of scans', () => {
  it('counts everyone let in, though the screen keeps the last eight rows', () => {
    let stack = EMPTY_STACK;
    for (let id = 1; id <= 10; id += 1) stack = scanned(stack, id, person(`p${id}`));
    stack = refused(stack, 11, 'expired');
    expect(stack.outcomes).toHaveLength(8);
    expect(stack.outcomes[0]).toMatchObject({ kind: 'error', id: 11 });
    expect(stack.admitted.size).toBe(10);
  });

  it('counts a person scanned twice once', () => {
    const stack = scanned(scanned(EMPTY_STACK, 1, person('lea')), 2, person('lea'));
    expect(stack.admitted.size).toBe(1);
  });

  // The volunteer tapped Undo on the wrong pass, and the row stayed as it was.
  it('shows an undo on its row, and takes the person out of the count', () => {
    let stack = scanned(scanned(EMPTY_STACK, 1, person('lea')), 2, person('tom'));
    stack = undoing(stack, 1);
    expect(undoOf(stack)).toEqual([
      [2, 'none'],
      [1, 'sending'],
    ]);
    stack = undone(stack, 'lea', 2);
    expect(undoOf(stack)).toEqual([
      [2, 'none'],
      [1, 'done'],
    ]);
    expect([...stack.admitted]).toEqual(['tom']);
  });

  it('keeps a failed undo on its row: the person is still marked present', () => {
    const stack = undoFailed(undoing(scanned(EMPTY_STACK, 1, person('lea')), 1), 1, FAILURE);
    expect(stack.outcomes[0]).toMatchObject({ undo: 'failed', undoFailure: FAILURE });
    expect(stack.admitted.size).toBe(1);
  });

  it('undoes every scan of the person made before the press, and not a later one', () => {
    let stack = EMPTY_STACK;
    for (const id of [1, 2]) stack = scanned(stack, id, person('lea'));
    // Undo on row 1, the older one, while row 2 is there; the third scan lands before the answer.
    stack = scanned(undoing(stack, 1), 3, person('lea'));
    stack = undone(stack, 'lea', 2);
    expect(undoOf(stack)).toEqual([
      [3, 'none'],
      [2, 'done'],
      [1, 'done'],
    ]);
    // The scan made after the press let them in again.
    expect(stack.admitted.size).toBe(1);
  });
});

/** web-staff has no React test setup, so the wiring is read as text (`arrived-today.screens.test.ts`). */
describe('the screens', () => {
  const read = (...path: string[]) => readFileSync(join(__dirname, '../../..', ...path), 'utf8');
  const overlay = read('src/components/ScanOverlay.tsx');

  it('the lane counts the people let in, and waits for the undo to answer', () => {
    expect(overlay).toContain('{stack.admitted.size}');
    expect(overlay).toMatch(/onUndo\(personId\)\s*\.then\(\(\) => setStack\(\(s\) => undone\(/);
    expect(overlay).toMatch(/\.catch\([^)]*\) =>\s*setStack\(\(s\) => undoFailed\(/);
    // The desk's own undo answers nothing: its failure was on the desk, behind the overlay.
    expect(read('app/desk/page.tsx')).toContain('onUndo={desk.undoScan}');
  });

  it('the gear table holds its buttons while a result is sent, and keeps the reason on a failure', () => {
    const row = read('app/gear/WeaponRow.tsx');
    expect(row).toMatch(
      /setAnswer\(\{ saving: true, failure: null \}\);\s*const failure = await onRecord\(result, reason\);/,
    );
    expect(row).toMatch(
      /setAnswer\(\{ saving: false, failure \}\);\s*if \(failure\) return;\s*setAsking\(false\);/,
    );
    expect(row).toContain('onCancel={recheck ? () => show(setRecheck, false) : undefined}');
    // Recorded, but the list could not be read again: the result shows, so nobody taps twice.
    expect(read('src/lib/useGear.ts')).toMatch(
      /await reload\(\);\s*\} catch \(err\) \{\s*show\(personId, weaponId, \{ result, reason: reason \?\? null \}\);/,
    );
  });
});
