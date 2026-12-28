import { describe, expect, it } from 'vitest';
import { formatHHMM } from './format-hhmm';

describe('formatHHMM', () => {
  it("reads the Event's clock, whatever the viewer's is", () => {
    expect(formatHHMM('2026-12-12T09:00:00.000Z', 'fr', 'Europe/Paris')).toBe('10:00');
    expect(formatHHMM('2026-12-12T09:00:00.000Z', 'en', 'America/New_York')).toBe('04:00');
  });

  it('gives a dash for no time, or one that cannot be read', () => {
    expect(formatHHMM(null, 'en', 'Europe/Paris')).toBe('—');
    expect(formatHHMM('soon', 'en', 'Europe/Paris')).toBe('—');
  });
});
