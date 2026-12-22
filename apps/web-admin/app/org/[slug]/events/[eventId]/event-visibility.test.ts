import { describe, expect, it } from 'vitest';
import { eventVisibility } from './event-visibility';

const standard = (status: string) => eventVisibility({ status, eventKind: 'standard' });

describe('eventVisibility', () => {
  it('draft is hidden and can be published', () => {
    expect(standard('draft')).toEqual({ isPublic: false, canToggle: true, mode: 'publish' });
  });

  it('published is public and can be hidden', () => {
    expect(standard('published')).toEqual({ isPublic: true, canToggle: true, mode: 'unpublish' });
  });

  it('running is public but not toggleable here (lifecycle status)', () => {
    expect(standard('running')).toEqual({ isPublic: true, canToggle: false, mode: null });
  });

  it('completed is public but not toggleable here', () => {
    expect(standard('completed')).toEqual({ isPublic: true, canToggle: false, mode: null });
  });

  // Old-code review E1: the card said "hidden" for an archived Event, whose public page stays up,
  // and "visible" for a published TEST Event, which the public never sees. It now reads the API's
  // own rule.
  it('archived is still public: its page stays up, only writes are locked', () => {
    expect(standard('archived')).toEqual({ isPublic: true, canToggle: false, mode: null });
  });

  it('a TEST Event is hidden whatever its status, and still toggles draft ↔ published', () => {
    for (const status of ['published', 'running', 'completed', 'archived']) {
      expect(eventVisibility({ status, eventKind: 'test' }).isPublic, status).toBe(false);
    }
    expect(eventVisibility({ status: 'published', eventKind: 'test' }).mode).toBe('unpublish');
  });

  it('a club Event is public like a standard one', () => {
    expect(eventVisibility({ status: 'published', eventKind: 'club' }).isPublic).toBe(true);
  });
});
