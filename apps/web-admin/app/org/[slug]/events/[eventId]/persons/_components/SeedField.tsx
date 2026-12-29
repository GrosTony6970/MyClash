'use client';

import { useState } from 'react';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';

interface Props {
  apiUrl: string;
  registrationId: string;
  seed: number | null;
  fighterName: string;
  readOnly: boolean;
  /** The roster is read again: it holds the seed as it is saved. */
  onChanged: () => void;
}

/** What is typed, as a seed: a whole number from 1, null for an empty box, undefined for neither. */
function seedOf(typed: string): number | null | undefined {
  const text = typed.trim();
  if (text === '') return null;
  return /^[1-9]\d{0,5}$/.test(text) ? Number(text) : undefined;
}

/** What the box says, and its PATCH. After a refusal the box says what is saved, never what was typed. */
function useSeed({ apiUrl, registrationId, seed, onChanged }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const saved = seed === null ? '' : String(seed);
  const [typed, setTyped] = useState(saved);
  const [busy, setBusy] = useState(false);

  function putBack(message: string | null) {
    setTyped(saved);
    if (message) toast.error(message);
  }

  async function save() {
    const next = seedOf(typed);
    if (next === seed || busy) return;
    if (next === undefined) return putBack(t('organizer.persons.seed.invalid'));
    setBusy(true);
    const path = `/api/v1/registrations/${registrationId}/seed`;
    const r = await apiRequest(apiUrl, path, { method: 'PATCH', body: { seed: next } });
    setBusy(false);
    if (r.ok) onChanged();
    else putBack(failureMessage(r, t, t('organizer.persons.seed.failed')));
  }

  return { t, typed, setTyped, busy, save };
}

/**
 * A Fighter's seed in one Tournament, on the roster's tab of that Tournament. Saved when the box is left or
 * Enter is pressed. A seed orders the next draw only: Pools and a bracket already made do not move.
 *
 * The page keys it on the saved seed, so a roster read again with another organiser's change shows it.
 */
export function SeedField(props: Props) {
  const { t, typed, setTyped, busy, save } = useSeed(props);
  return (
    <label className="inline-flex items-center gap-1 text-xs text-muted">
      {t('organizer.persons.seed.label')}
      <input
        type="text"
        inputMode="numeric"
        aria-label={t('organizer.persons.seed.of', { name: props.fighterName })}
        value={typed}
        disabled={props.readOnly || busy}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className="w-14 rounded-md border border-border bg-surface px-2 py-0.5 text-foreground disabled:opacity-50"
      />
    </label>
  );
}
