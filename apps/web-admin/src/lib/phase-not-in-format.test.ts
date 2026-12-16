import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { phaseNotInFormat } from './phase-not-in-format';

/**
 * The format's refusal of a phase (S3), in both shapes it arrives in: a door names the phase, the
 * database's race refusal does not, and the page then names its own.
 */
const refused = (status: number, details: Record<string, unknown> | null): ApiFailure =>
  ({
    ok: false,
    kind: 'http',
    status,
    code: null,
    detail: 'refused',
    details,
    validationErrors: null,
  }) as ApiFailure;

describe('phaseNotInFormat', () => {
  it('a door names its phase', () => {
    const door = refused(409, { reason: 'phase_not_in_format', phase: 'swiss' });
    expect(phaseNotInFormat(door, 'pool')).toBe('swiss');
  });

  it('the database names none: the page names its own', () => {
    const trigger = refused(409, { reason: 'phase_not_in_format' });
    expect(phaseNotInFormat(trigger, 'double_elim')).toBe('double_elim');
    const odd = refused(409, { reason: 'phase_not_in_format', phase: 'toString' });
    expect(phaseNotInFormat(odd, 'pool')).toBe('pool');
  });

  it('any other answer is none of it', () => {
    expect(phaseNotInFormat(refused(409, { reason: 'format_drops_phase' }), 'pool')).toBeNull();
    expect(phaseNotInFormat(refused(400, { reason: 'phase_not_in_format' }), 'pool')).toBeNull();
    expect(phaseNotInFormat({ ok: false, kind: 'network' } as ApiFailure, 'pool')).toBeNull();
  });
});
