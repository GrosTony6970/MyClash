'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useConfirm, useToast } from '@myclash/ui';
import { apiRequest, failureCode, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';

const apiUrl = getPublicApiUrl();

/**
 * Ruling 66: a format whose ending drops a bracket no bout of which has started may still be saved.
 * The Format tab asks first, deletes the bracket through its own door (`DELETE /phases/:id`), then
 * saves; the save itself never deletes. The races, named: a bout scored between the read and the
 * delete makes the door refuse (`scored_bouts_would_be_discarded`: no count is sent), said here, and
 * the format stays unsaved; a bracket made again by another organiser between the delete and the
 * save makes the save refuse (`format_drops_phase`, `named-refusal.ts`); a bout started but not
 * scored inside the confirm's seconds goes with the bracket (accepted, the plan's Task 8). A save
 * refused or lost after the delete leaves the bracket gone and the format as it was: the next Save
 * sends the format alone (the form already knows the bracket is gone), and no bracket is lost twice.
 */
export function useBracketSwap() {
  const { t } = useI18n();
  const toast = useToast();
  const { confirm, confirmDialog } = useConfirm();

  /** Asks, then deletes the bracket: whether it is gone. */
  async function swap(bracketId: string, formatName: string): Promise<boolean> {
    const sure = await confirm({
      title: t('organizer.tournaments.formatCards.swap.title', { name: formatName }),
      description: t('organizer.tournaments.formatCards.swap.text'),
      confirmLabel: t('organizer.tournaments.formatCards.swap.confirm'),
      cancelLabel: t('actions.cancel'),
      danger: true,
    });
    if (!sure) return false;
    const r = await apiRequest(apiUrl, `/api/v1/phases/${bracketId}`, { method: 'DELETE' });
    if (r.ok) return true;
    const message =
      failureCode(r) === 'scored_bouts_would_be_discarded'
        ? t('organizer.tournaments.formatCards.swap.scored')
        : failureMessage(r, t, t('organizer.tournaments.formatCards.swap.deleteError'));
    if (message) toast.error(message);
    return false;
  }

  return { swap, dialog: confirmDialog };
}
