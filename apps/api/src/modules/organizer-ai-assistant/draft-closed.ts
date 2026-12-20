import { ConflictException } from '@nestjs/common';

export type DraftStatus = 'draft' | 'ready' | 'failed' | 'applied' | 'rejected';

/**
 * The statuses a draft may still change from. An applied draft's actions ran and a rejected
 * one was refused: both are closed (ruling 994). Marie applies a draft that generates 4 Pools;
 * an edit that made it `ready` again would let a second Apply generate them again.
 */
export const OPEN_STATUSES: DraftStatus[] = ['draft', 'ready', 'failed'];

/**
 * The refusal of a change to a closed draft, or to one that changed since it was shown, with a code
 * the page and Claude's `apply_draft` read (`draft_closed`). Its words name no id.
 */
export function draftClosed(message: string): ConflictException {
  return new ConflictException({ code: 'draft_closed', message });
}
