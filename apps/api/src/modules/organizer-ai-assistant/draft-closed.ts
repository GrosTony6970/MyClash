import { ConflictException } from '@nestjs/common';

/**
 * The refusal of a change to a closed draft, or to one that changed since it was shown, with a code
 * the page and Claude's `apply_draft` read (`draft_closed`). Its words name no id.
 */
export function draftClosed(message: string): ConflictException {
  return new ConflictException({ code: 'draft_closed', message });
}
