'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { Field } from './SettingsFields';

function useAiDraft(eventId: string, onDrafted: (text: string) => void) {
  const { t, locale } = useI18n();
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function draft() {
    setDrafting(true);
    setError(null);
    const r = await apiRequest<{ content: string }>(
      getPublicApiUrl(),
      `/api/v1/generated-content/organizer_content/${eventId}/generate?locale=${locale}`,
      { method: 'POST' },
    );
    setDrafting(false);
    // A refused generation says whether it was the budget, the key or the provider.
    if (r.ok) onDrafted(r.data.content);
    else setError(failureMessage(r, t, t('organizer.events.aiDraftError')));
  }

  return { drafting, error, draft };
}

/** The words of the Event's public page, typed or drafted by the AI. A draft is an edit: not saved yet. */
export function DescriptionField({
  eventId,
  value,
  onChange,
}: {
  eventId: string;
  value: string;
  onChange: (text: string) => void;
}) {
  const { t } = useI18n();
  const { drafting, error, draft } = useAiDraft(eventId, onChange);

  return (
    <div className="grid gap-2 sm:col-span-2">
      <Field label={t('organizer.events.publicLanding')}>
        <textarea
          rows={4}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="rounded-md border border-border bg-surface px-3 py-2 text-sm disabled:opacity-50"
        />
      </Field>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void draft()}
          disabled={drafting}
          className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground-secondary hover:bg-background disabled:opacity-50"
        >
          {drafting ? t('organizer.events.aiDrafting') : t('organizer.events.aiDraft')}
        </button>
        {error && (
          <span role="alert" className="text-xs text-danger">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}
