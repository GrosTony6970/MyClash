'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useState } from 'react';
import { Button, FormField } from '@myclash/ui';
import { SEAT_WEAPONS_MAX, seatWeaponOf, seatWeaponsOf } from '@myclash/types/seat-weapons';
import { ReadFailed } from '@/components/ReadFailed';
import { useWeaponCatalog } from '@/hooks/useWeaponOptions';
import type { TeamDuels } from '@/lib/duel-seats';
import { pickerCountOf, type SeatIssue, type SeatsRead } from './seat-weapons-form';

interface BlockProps {
  read: { seats: SeatsRead; teamDuels: TeamDuels | null };
  /** The label the last Save had refused, said under its picker while it still holds it. */
  issue: SeatIssue | null;
  /** The Armoury is on: no weapon per seat beside it (armoury spec, call 3). */
  disabled: boolean;
}

/**
 * "Weapon per seat", a block of the Team rules tab (slice 7c; rulings 1317, 1334; Calls 69, 71): a
 * LABEL per number, saved by the tab's one Save. Closed while no label is stored and the organiser
 * has not asked for it: its title, its help line and one button. The pickers, and the weapon
 * list's read, mount only once open. Closed to changes, with one sentence, while the Armoury is on.
 */
export function SeatWeaponsBlock({ read, issue, disabled }: BlockProps) {
  const { t } = useI18n();
  const [opened, setOpened] = useState(false);
  return (
    <div className="space-y-3 rounded-md border border-border p-4" data-testid="seat-weapons">
      <p className="text-sm font-medium text-foreground">
        {t('organizer.teams.seatWeapons.title')}
      </p>
      <p className="text-xs text-muted">{t('organizer.teams.seatWeapons.help')}</p>
      {disabled && <p className="text-xs text-muted">{t('organizer.armoury.stock.seatsOff')}</p>}
      <fieldset disabled={disabled} className="space-y-3">
        {opened || read.seats.saved.length > 0 ? (
          <SeatWeaponPickers seats={read.seats} teamDuels={read.teamDuels} issue={issue} />
        ) : (
          <Button variant="outline" size="sm" onClick={() => setOpened(true)}>
            {t('organizer.teams.seatWeapons.open')}
          </Button>
        )}
      </fieldset>
    </div>
  );
}

/**
 * One picker per number a bout can use (Call 74), and "Add a number" while under 10. A caller of
 * `useWeaponCatalog` on the tab (Call 71), with the Armoury's rows: the two are never both open
 * on a fresh read, as a Tournament holds one or the other. A change keeps the list in its one shape
 * (`seatWeaponsOf`): a label set, then put back to None, leaves the tab clean.
 */
function SeatWeaponPickers(props: {
  seats: SeatsRead;
  teamDuels: TeamDuels | null;
  issue: SeatIssue | null;
}) {
  const { seats, issue } = props;
  const { t } = useI18n();
  const { options: active, failed, retry } = useWeaponCatalog();
  const [asked, setAsked] = useState(0);
  const count = pickerCountOf(seats, props.teamDuels, asked);
  const pick = (n: number, name: string) => {
    const list = Array.from({ length: Math.max(n, seats.list.length) }, (_, i) => seats.list[i]);
    list[n - 1] = name;
    seats.set(seatWeaponsOf(list));
  };
  return (
    <>
      {failed && (
        <ReadFailed message={t('organizer.tournaments.settings.weaponsUnread')} onRetry={retry} />
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {Array.from({ length: count }, (_, i) => i + 1).map((n) => {
          const value = seatWeaponOf(seats.list, n);
          const refused = issue?.seat === n && issue.value === value;
          return (
            <SeatWeaponPicker
              key={n}
              n={n}
              value={value}
              kept={seatWeaponOf(seats.saved, n)}
              active={active}
              error={refused ? issue.sentence : undefined}
              onChange={(name) => pick(n, name)}
            />
          );
        })}
      </div>
      {count < SEAT_WEAPONS_MAX && (
        <Button variant="outline" size="sm" onClick={() => setAsked(count + 1)}>
          {t('organizer.teams.seatWeapons.addNumber')}
        </Button>
      )}
    </>
  );
}

/**
 * One number's picker, on `FormField` (known-deviations D6) in the `GenderSelect` shape: None, then
 * the active weapons, with the label stored at this number kept first when it left the list (the
 * server keeps an unchanged one, as the Tournament's weapon on its own tab).
 */
function SeatWeaponPicker(props: {
  n: number;
  value: string | null;
  kept: string | null;
  active: string[];
  error: string | undefined;
  onChange: (name: string) => void;
}) {
  const { kept, active } = props;
  const { t } = useI18n();
  const seat = t('organizer.teams.seat', { n: props.n });
  const names = kept && !active.includes(kept) ? [kept, ...active] : active;
  return (
    <FormField label={seat} error={props.error}>
      {(control) => (
        <select
          {...control}
          aria-label={t('organizer.teams.seatWeapons.pickerName', { seat })}
          value={props.value ?? ''}
          onChange={(e) => props.onChange(e.target.value)}
          className="w-full border border-border rounded-lg bg-surface px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
        >
          <option value="">{t('common.none')}</option>
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      )}
    </FormField>
  );
}
