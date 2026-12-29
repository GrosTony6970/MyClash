'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { statusLabel, TournamentColorDot } from '@myclash/ui';
import { ReadFailed } from '@/components/ReadFailed';
import { useWeaponCatalog } from '@/hooks/useWeaponOptions';
import { TOURNAMENT_COLORS } from '@myclash/types/word-keys';
import { CapacityFields } from './CapacityFields';
import { EntrantKindField } from './EntrantKindField';
import { numberOrNull, textOf, type EntrantKind } from './entrant-kind';

/**
 * What makes a Tournament itself: its kind of entrant (a team's size and blind line-up), name,
 * link name, weapon, colour and caps. The ONE owner of these fields, for the wizard's first step
 * and the Tournament settings tab (wizard plan, B5, A3); each surface owns its save. Controlled:
 * every change hands the whole value back.
 */
export interface TournamentFieldsValue {
  entrantKind: EntrantKind;
  /** A team Tournament's default team size; null for none. */
  teamDefaultSize: number | null;
  blindLineUp: boolean;
  name: string;
  slug: string;
  weapon: string | null;
  /** The identity colour (`TOURNAMENT_COLORS`); null for none. */
  color: string | null;
  /** Null: no cap. */
  maxParticipants: number | null;
  maxWaitlist: number | null;
}

export function TournamentFields({
  value,
  onChange,
  kindFixed,
  slugLocked,
  disabled = false,
}: {
  value: TournamentFieldsValue;
  onChange: (next: TournamentFieldsValue) => void;
  /** The kind is settled: the Tournament holds an entrant (`entrant_kind_is_settled`). */
  kindFixed: boolean;
  /** The link name is fixed once the Tournament exists. */
  slugLocked: boolean;
  disabled?: boolean;
}) {
  const set = (next: Partial<TournamentFieldsValue>) => onChange({ ...value, ...next });
  return (
    <div className="space-y-4">
      <EntrantKindField
        kind={value.entrantKind}
        onKind={(entrantKind) => set({ entrantKind })}
        teamDefaultSize={textOf(value.teamDefaultSize)}
        onTeamDefaultSize={(text) => set({ teamDefaultSize: numberOrNull(text) })}
        blindLineUp={value.blindLineUp}
        onBlindLineUp={(blindLineUp) => set({ blindLineUp })}
        fixed={kindFixed}
        disabled={disabled}
      />
      <NameFields value={value} set={set} slugLocked={slugLocked} />
      <WeaponField value={value.weapon} onChange={(weapon) => set({ weapon })} />
      <ColorField value={value.color} onChange={(color) => set({ color })} />
      <CapacityFields
        kind={value.entrantKind}
        maxParticipants={textOf(value.maxParticipants)}
        maxWaitlist={textOf(value.maxWaitlist)}
        onMaxParticipants={(text) => set({ maxParticipants: numberOrNull(text) })}
        onMaxWaitlist={(text) => set({ maxWaitlist: numberOrNull(text) })}
      />
    </div>
  );
}

type Setter = (next: Partial<TournamentFieldsValue>) => void;

/** The name, and the link name made from it (fixed once the Tournament exists). */
function NameFields({
  value,
  set,
  slugLocked,
}: {
  value: TournamentFieldsValue;
  set: Setter;
  slugLocked: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('organizer.tournaments.settings.name')}>
        <input
          data-testid="tournament-name"
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
          className="w-full rounded-md border border-border px-3 py-2 text-sm"
        />
      </Field>
      <Field
        label={t('organizer.tournaments.settings.slug')}
        help={t('organizer.tournaments.settings.slugHelp')}
      >
        <input
          value={value.slug}
          onChange={(e) => set({ slug: e.target.value })}
          disabled={slugLocked}
          className="w-full rounded-md border border-border px-3 py-2 text-sm font-mono disabled:bg-background disabled:text-muted"
        />
      </Field>
    </>
  );
}

/** The weapon, from the catalogue. */
function WeaponField({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (weapon: string | null) => void;
}) {
  const { t } = useI18n();
  const { options: weaponOptions, failed, retry } = useWeaponCatalog();
  // A stored weapon no longer in the catalogue stays offered until it is changed (the API takes
  // an unchanged legacy value).
  const weapons =
    value && !weaponOptions.includes(value) ? [value, ...weaponOptions] : weaponOptions;
  return (
    <>
      <Field
        label={t('organizer.tournaments.settings.weapon')}
        help={t('organizer.tournaments.settings.weaponHelp')}
      >
        <select
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
          className="w-full rounded-md border border-border px-3 py-2 text-sm"
        >
          <option value="">{t('common.none')}</option>
          {weapons.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </Field>
      {failed && (
        <ReadFailed message={t('organizer.tournaments.settings.weaponsUnread')} onRetry={retry} />
      )}
    </>
  );
}

function ColorField({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (color: string | null) => void;
}) {
  const { t } = useI18n();
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-foreground-secondary">
        {t('organizer.tournaments.settings.colorLabel')}
      </legend>
      <div className="flex items-center gap-2">
        <TournamentColorDot color={value} size="md" />
        <select
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
          aria-label={t('organizer.tournaments.settings.colorLabel')}
          className="flex-1 rounded-md border border-border px-3 py-2 text-sm"
        >
          <option value="">{t('organizer.tournaments.settings.colorNone')}</option>
          {TOURNAMENT_COLORS.map((c) => (
            <option key={c} value={c}>
              {statusLabel('color', c, t)}
            </option>
          ))}
        </select>
      </div>
      <p className="text-[11px] text-muted">{t('organizer.tournaments.settings.colorHelp')}</p>
    </fieldset>
  );
}

/** A field under its name. The help stays out of the label, which is the field's name. */
function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div>
      <label className="block">
        <span className="block text-xs font-medium text-foreground-secondary mb-1">{label}</span>
        {children}
      </label>
      {help && <p className="mt-1 text-xs text-muted">{help}</p>}
    </div>
  );
}
