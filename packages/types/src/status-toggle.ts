/**
 * The one rule of a visibility switch, an Event's and a Tournament's alike (slice S3, B1; slice
 * S5, ruling 1058): a draft can be published, and a published one put back to draft. Nothing else:
 * running, completed and archived are steps of an Event's or a Tournament's life, not a switch.
 * The Publish and Unpublish buttons and Claude's status drafts (`set_event_status`,
 * `set_tournament_status`, checked when drafted and again at Apply) all ask it, so a draft made
 * earlier never republishes an Event or a Tournament that has started or ended since.
 */

/** The status the switch moves a row of `status` to, or null when it cannot move it. */
export function statusToggle(status: unknown): 'published' | 'draft' | null {
  if (status === 'draft') return 'published';
  if (status === 'published') return 'draft';
  return null;
}
