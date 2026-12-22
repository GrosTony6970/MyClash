import { isPublicEvent, statusToggle, type EventKind } from '@myclash/types';

/**
 * Maps an event's `status` to its public-visibility + toggle state, so the
 * overview card and the events list agree on one rule.
 *
 * Public visibility is the API's own rule, `isPublicEvent` (@myclash/types): any
 * Event but a draft, unless it is a TEST Event. An archived Event's page stays public.
 * The visibility toggle only flips draft ↔ published (the
 * publish/unpublish endpoints; the rule is `statusToggle`, which Claude's
 * status drafts ask too); running/completed/archived are lifecycle states, not
 * a simple toggle, so they're surfaced read-only.
 */
export interface EventVisibility {
  /** Shown on the public site? */
  isPublic: boolean;
  /** Can the visibility be toggled here (draft ↔ published only)? */
  canToggle: boolean;
  /** The publish/unpublish endpoint suffix to POST, or null when not toggleable. */
  mode: 'publish' | 'unpublish' | null;
}

export function eventVisibility(event: { status: string; eventKind: EventKind }): EventVisibility {
  const target = statusToggle(event.status);
  return {
    isPublic: isPublicEvent({ status: event.status, event_kind: event.eventKind }),
    canToggle: target !== null,
    mode: target === 'published' ? 'publish' : target === 'draft' ? 'unpublish' : null,
  };
}
