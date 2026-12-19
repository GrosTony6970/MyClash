import { describe, expect, it } from 'vitest';
import { eventStatusToggle } from './event-status-toggle';

describe('eventStatusToggle', () => {
  it('publishes a draft, and puts a published Event back to draft', () => {
    expect(eventStatusToggle('draft')).toBe('published');
    expect(eventStatusToggle('published')).toBe('draft');
  });

  it.each(['running', 'completed', 'archived', '', null, undefined, 'Draft'])(
    'moves no Event of status %s',
    (status) => {
      expect(eventStatusToggle(status)).toBeNull();
    },
  );
});
