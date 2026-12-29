'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import type { ConfirmOptions, Translator } from '@myclash/ui';
import { errorOutcome, successOutcome, type Outcome } from '@/components/PageAlert';
import { getPublicApiUrl } from '@/lib/api-url';
import { closeEventQuestion } from '@/lib/close-event';
import { changesOf, formOf, type EventRow, type SettingsForm } from './event-settings-form';
import { useEventRow } from './useEventRow';
import { useEventVenues, type EventVenues } from './useEventVenues';

async function saveVenues(venues: EventVenues, t: Translator): Promise<Outcome> {
  const r = await venues.save();
  if ('failure' in r) {
    const parts = [t('organizer.events.venuesNotSaved'), failureMessage(r.failure, t, '')];
    return errorOutcome(parts.filter(Boolean).join(' '));
  }
  if (r.kept.length === 0) return successOutcome(t('organizer.events.saved'));
  return successOutcome(t('organizer.events.venuesBlocked', { venues: r.kept.join(', ') }));
}

/** `edits` less those a save has just sent. One typed while it was on its way stays. */
function editsLeft(edits: Partial<SettingsForm>, sent: Partial<SettingsForm>) {
  const keys = Object.keys(edits) as Array<keyof SettingsForm>;
  const left = keys.filter((key) => edits[key] !== sent[key]);
  return Object.fromEntries(left.map((key) => [key, edits[key]])) as Partial<SettingsForm>;
}

interface Page {
  eventId: string;
  orgId: string | null;
  /** The Event's status as the page knows it. */
  status: string | undefined;
  confirm: (question: ConfirmOptions) => Promise<boolean>;
  onSaved: () => void;
}

/** The settings of an Event: what is stored, the fields edited over it, and the one Save. */
export function useEventSettings({ eventId, orgId, status, confirm, onSaved }: Page) {
  const { t } = useI18n();
  const { row, setRow, unread, reread } = useEventRow(eventId, orgId, status);
  const venues = useEventVenues(eventId, orgId);
  const [edits, setEdits] = useState<Partial<SettingsForm>>({});
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const body = row ? changesOf(row, edits) : {};
  const fieldsChanged = Object.keys(body).length > 0;

  /** Null once the fields are saved, else the refusal. The venues come after: a list of their own. */
  async function saveFields(): Promise<Outcome | null> {
    const path = `/api/v1/events/${eventId}`;
    const r = await apiRequest<EventRow>(getPublicApiUrl(), path, { method: 'PATCH', body });
    if (!r.ok) return errorOutcome(failureMessage(r, t, t('organizer.events.saveError')) ?? '');
    setRow(r.data);
    setEdits((now) => editsLeft(now, edits));
    reread();
    onSaved();
    return null;
  }

  async function agreed(): Promise<boolean> {
    if (body['status'] !== 'completed') return true;
    return confirm(await closeEventQuestion(eventId, edits.name ?? row?.name ?? '', t));
  }

  async function save() {
    // Busy from the first press: the question reads counts, and what was typed meanwhile was not sent.
    setBusy(true);
    setOutcome(null);
    if (!(await agreed())) return setBusy(false);
    const refused = fieldsChanged ? await saveFields() : null;
    const saved = successOutcome(t('organizer.events.saved'));
    setOutcome(refused ?? (venues.changed ? await saveVenues(venues, t) : saved));
    setBusy(false);
  }

  const form = row ? { ...formOf(row), ...edits } : null;
  const edit = (change: Partial<SettingsForm>) => setEdits((before) => ({ ...before, ...change }));
  const dirty = fieldsChanged || venues.changed;
  return { row, unread, reread, venues, form, edit, dirty, busy, outcome, save };
}

export type EventSettingsState = ReturnType<typeof useEventSettings>;
