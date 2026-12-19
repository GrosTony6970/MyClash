/**
 * The one rule of an Event's visibility switch (slice S3, B1): a draft Event can be published, and
 * a published one put back to draft. Nothing else: running, completed and archived are steps of an
 * Event's life, not a switch. The Event page's switch and Claude's status drafts (`set_event_status`,
 * checked when drafted and again at Apply) both ask it, so a draft made earlier never republishes
 * an Event that has started or ended since.
 */

/** The status the switch moves an Event of `status` to, or null when it cannot move it. */
export function eventStatusToggle(status: unknown): 'published' | 'draft' | null {
  if (status === 'draft') return 'published';
  if (status === 'published') return 'draft';
  return null;
}
