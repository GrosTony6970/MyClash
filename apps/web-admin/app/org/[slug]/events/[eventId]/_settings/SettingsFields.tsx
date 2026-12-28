'use client';

import type { ReactNode } from 'react';
import { CountryCombobox, statusLabelKey } from '@myclash/ui';
import { asEventKind, EVENT_KINDS } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { EventZoneSelect } from '@/components/EventZoneSelect';
import type { SettingsForm } from './event-settings-form';

const BOX = 'rounded-md border border-border bg-surface px-3 py-2 text-sm disabled:opacity-50';
const STATUSES = ['draft', 'published', 'running', 'completed', 'archived'] as const;

interface FieldsProps {
  form: SettingsForm;
  edit: (change: Partial<SettingsForm>) => void;
}

/** One labelled field, with its help line under it. `wide`: the whole row of the grid. */
export function Field({
  label,
  help,
  wide,
  children,
}: {
  label: string;
  help?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <label
      className={`grid content-start gap-1 text-sm font-semibold text-foreground-secondary ${wide ? 'sm:col-span-2' : ''}`}
    >
      {label}
      {children}
      {help && <span className="text-xs font-normal text-muted">{help}</span>}
    </label>
  );
}

/** What the Event is: its name, its status and its kind. */
export function IdentityFields({ form, edit }: FieldsProps) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('organizer.newEvent.eventName')}>
        <input
          required
          value={form.name}
          onChange={(e) => edit({ name: e.target.value })}
          className={BOX}
        />
      </Field>
      <Field label={t('organizer.events.visibility')} help={t('organizer.events.statusHelp')}>
        <select
          value={form.status}
          onChange={(e) => edit({ status: e.target.value })}
          className={BOX}
        >
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(statusLabelKey('event', status))}
            </option>
          ))}
        </select>
      </Field>
      <Field
        wide
        label={t('organizer.events.eventKind')}
        help={t('organizer.events.eventKindHelp')}
      >
        <select
          value={form.eventKind}
          onChange={(e) => edit({ eventKind: asEventKind(e.target.value) })}
          className={BOX}
        >
          {EVENT_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`organizer.events.kinds.${kind}`)}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

/** When the Event is, on which clock. */
export function DateFields({ form, edit }: FieldsProps) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('organizer.newEvent.startDate')}>
        <input
          required
          type="date"
          value={form.startDate}
          onChange={(e) => edit({ startDate: e.target.value })}
          className={BOX}
        />
      </Field>
      <Field label={t('organizer.newEvent.endDate')}>
        <input
          required
          type="date"
          value={form.endDate}
          min={form.startDate}
          onChange={(e) => edit({ endDate: e.target.value })}
          className={BOX}
        />
      </Field>
      <Field
        wide
        label={t('organizer.eventHub.timezone')}
        help={t('organizer.newEvent.timezoneHelp')}
      >
        <EventZoneSelect
          id="eventTimezone"
          value={form.timezone}
          onChange={(timezone) => edit({ timezone })}
          className={BOX}
        />
      </Field>
    </>
  );
}

/** Where the Event is. Its venues have a list of their own. */
export function PlaceFields({ form, edit }: FieldsProps) {
  const { t, locale } = useI18n();
  return (
    <>
      <Field label={t('organizer.newEvent.city')}>
        <input
          value={form.city}
          onChange={(e) => edit({ city: e.target.value })}
          aria-label={t('organizer.newEvent.city')}
          placeholder={t('organizer.newEvent.cityPlaceholder')}
          className={BOX}
        />
      </Field>
      <Field label={t('organizer.newEvent.country')}>
        <CountryCombobox
          clearLabel={t('common.country.clear')}
          noMatchLabel={t('common.country.noMatch')}
          value={form.country}
          onChange={(country) => edit({ country })}
          locale={locale}
          placeholder={t('organizer.newEvent.countryPlaceholder')}
        />
      </Field>
    </>
  );
}
