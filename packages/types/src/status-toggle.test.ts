import { describe, expect, it } from 'vitest';
import { statusToggle } from './status-toggle';

describe('statusToggle', () => {
  it('publishes a draft, and puts a published Event or Tournament back to draft', () => {
    expect(statusToggle('draft')).toBe('published');
    expect(statusToggle('published')).toBe('draft');
  });

  it.each(['running', 'completed', 'archived', '', null, undefined, 'Draft'])(
    'moves nothing of status %s',
    (status) => {
      expect(statusToggle(status)).toBeNull();
    },
  );
});
