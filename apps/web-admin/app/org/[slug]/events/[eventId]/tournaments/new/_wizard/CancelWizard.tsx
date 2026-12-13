'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';
import { Button, Modal, useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';
import { getPublicApiUrl } from '@/lib/api-url';

const apiUrl = getPublicApiUrl();

interface Props {
  /** The draft, once the first step made it. */
  tournamentId: string | null;
  /** The step holds edits not saved: leaving loses them, and the question says so. */
  dirty: boolean;
  /** The Event is archived: nothing here can be saved or deleted, so there is nothing to ask. */
  readOnly: boolean;
  /** A save is out: its answer opens the next step, so leaving waits for it. */
  busy: boolean;
  /** The list of Tournaments, where every way out goes. */
  list: string;
}

/**
 * "Cancel" of the wizard (wizard plan, decision 7; D19). It used to leave without a word, and the
 * draft stayed in the list. Before the draft exists there is nothing to keep and it just leaves;
 * after, it asks: delete the draft, keep it for later, or stay.
 */
export function CancelWizard({ tournamentId, dirty, readOnly, busy, list }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [reading, setReading] = useState(false);
  const [question, setQuestion] = useState<{ id: string; mayDelete: boolean } | null>(null);

  async function cancel() {
    if (!tournamentId || readOnly) return router.push(list);
    setReading(true);
    const mayDelete = await mayDeleteDraft(tournamentId);
    setReading(false);
    setQuestion({ id: tournamentId, mayDelete });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void cancel()}
        disabled={reading || busy}
        className="mt-4 text-xs text-muted hover:text-foreground-secondary disabled:opacity-50"
      >
        {t('actions.cancel')}
      </button>
      {question && (
        <CancelQuestion
          {...question}
          dirty={dirty}
          onStay={() => setQuestion(null)}
          onLeave={() => router.push(list)}
        />
      )}
    </>
  );
}

/**
 * Whether the question offers the delete: only a draft, and only to a reader the server says may
 * edit it. A read that fails offers none: keeping the draft is always safe. The server is the judge
 * of the delete itself.
 */
async function mayDeleteDraft(tournamentId: string): Promise<boolean> {
  const r = await apiRequest<{ status?: string; viewer_may_edit?: boolean }>(
    apiUrl,
    `/api/v1/tournaments/${tournamentId}`,
  );
  return r.ok && r.data.status === 'draft' && r.data.viewer_may_edit !== false;
}

function CancelQuestion({
  id,
  mayDelete,
  dirty,
  onStay,
  onLeave,
}: {
  id: string;
  mayDelete: boolean;
  dirty: boolean;
  onStay: () => void;
  onLeave: () => void;
}) {
  const { t } = useI18n();
  const { deleting, deleteDraft } = useDeleteDraft(id, onLeave);
  return (
    <Modal
      open
      onClose={onStay}
      busy={deleting}
      title={t('organizer.tournaments.wizard.cancelTitle')}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="cancel" onClick={onStay} disabled={deleting}>
            {t('common.leaveGuard.stay')}
          </Button>
          {mayDelete && (
            <Button variant="danger" onClick={() => void deleteDraft()} disabled={deleting}>
              {t('organizer.tournaments.wizard.cancelDelete')}
            </Button>
          )}
          <Button onClick={onLeave} disabled={deleting}>
            {t('organizer.tournaments.wizard.cancelKeep')}
          </Button>
        </div>
      }
    >
      <div className="space-y-2 text-sm text-foreground-secondary">
        <p>{t('organizer.tournaments.wizard.cancelBody')}</p>
        {mayDelete && <p>{t('organizer.tournaments.wizard.cancelDeleteWarning')}</p>}
        {dirty && <p>{t('organizer.tournaments.wizard.cancelUnsaved')}</p>}
      </div>
    </Modal>
  );
}

/** Deletes the draft, then leaves. Refused, it says why and the question stays. */
function useDeleteDraft(id: string, onDeleted: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const { refetchEvents } = useOrganizerSelectedEvent();
  const [deleting, setDeleting] = useState(false);

  async function deleteDraft() {
    setDeleting(true);
    const r = await apiRequest(apiUrl, `/api/v1/tournaments/${id}`, { method: 'DELETE' });
    setDeleting(false);
    if (!r.ok) {
      const message = failureMessage(r, t, t('organizer.tournaments.deleteError'));
      if (message) toast.error(message);
      return;
    }
    toast.success(t('organizer.tournaments.deleted'));
    // The menu's Teams entry follows the Event's team Tournaments: the last one may be gone.
    void refetchEvents();
    onDeleted();
  }
  return { deleting, deleteDraft };
}
