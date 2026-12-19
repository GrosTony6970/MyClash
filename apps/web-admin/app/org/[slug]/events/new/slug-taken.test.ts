import type { ApiFailure } from '@myclash/api-client';
import { describe, expect, it } from 'vitest';
import { slugTakenMessage } from './slug-taken';

const t = (key: string, values?: Record<string, string>) =>
  values ? `${key} ${JSON.stringify(values)}` : key;
const conflict = (code: string | null, details: Record<string, unknown> | null): ApiFailure => ({
  kind: 'http',
  status: 409,
  detail: 'Another Event already uses the web address "open".',
  validationErrors: null,
  code,
  details,
});

describe('slugTakenMessage', () => {
  it('names the suggestion when the server found a free one', () => {
    expect(slugTakenMessage(conflict('event_slug_taken', { suggestion: 'open-2' }), t)).toBe(
      'organizer.newEvent.validation.slugTakenTry {"suggestion":"open-2"}',
    );
  });

  it('asks for another address when the server found none', () => {
    expect(slugTakenMessage(conflict('event_slug_taken', { suggestion: null }), t)).toBe(
      'organizer.newEvent.validation.slugTaken',
    );
  });

  it('leaves any other failure to the caller', () => {
    expect(slugTakenMessage(conflict('database_refused', null), t)).toBeNull();
    expect(slugTakenMessage({ kind: 'network' } as ApiFailure, t)).toBeNull();
  });
});
