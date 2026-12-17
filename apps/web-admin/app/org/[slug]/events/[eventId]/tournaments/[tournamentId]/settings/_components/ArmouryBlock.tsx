'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useId } from 'react';
import { Button, FormField, Switch } from '@myclash/ui';
import { ARMOURY_COUNT_MAX, ARMOURY_NAME_MAX, ARMOURY_TYPES_MAX } from '@myclash/types/armoury';
import { useWeaponOptions } from '@/hooks/useWeaponOptions';
import {
  armouryCountWords,
  blankArmouryRow,
  type ArmouryForm,
  type ArmouryRow,
} from './armoury-form';

interface BlockProps {
  armoury: ArmouryForm;
  set: (armoury: ArmouryForm) => void;
  /** A weapon per seat is picked: the Armoury cannot be switched on (call 3). */
  seatsSet: boolean;
  /** What the last Save found wrong with the Armoury, said under its rows. */
  issue: string | null;
}

/**
 * "Armoury", under "Weapon per seat" on the Team rules tab (rulings 1406, 1421, 1422; armoury
 * spec, calls 3, 11, 12): a switch, then the weapons the Fighters roll for, each with a count,
 * saved by the tab's one Save. Switching it on opens one empty row. It cannot be switched on while
 * a weapon per seat is picked; it can always be switched off (ruling 1422).
 */
export function ArmouryBlock({ armoury, set, seatsSet, issue }: BlockProps) {
  const { t } = useI18n();
  const title = t('organizer.armoury.stock.title');
  const on = armoury !== null;
  return (
    <div className="space-y-3 rounded-md border border-border p-4" data-testid="armoury">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <Switch
          checked={on}
          disabled={seatsSet && !on}
          onChange={(next) => set(next ? (armoury ?? [blankArmouryRow()]) : null)}
          ariaLabel={title}
        />
      </div>
      <p className="text-xs text-muted">{t('organizer.armoury.stock.help')}</p>
      {seatsSet && !on && (
        <p className="text-xs text-muted">{t('organizer.armoury.stock.seatsSet')}</p>
      )}
      {armoury !== null && <ArmouryRows rows={armoury} set={set} />}
      {issue && (
        <p role="alert" className="text-sm text-danger">
          {issue}
        </p>
      )}
    </div>
  );
}

/**
 * One row per weapon: its name (the weapon list proposed, any text taken: call 11) and its count;
 * "Add a weapon" while under 20, and the line "3 types, 9 weapons".
 */
function ArmouryRows({ rows, set }: { rows: ArmouryRow[]; set: (armoury: ArmouryForm) => void }) {
  const { t } = useI18n();
  const listId = useId();
  const names = useWeaponOptions();
  const change = (i: number, row: ArmouryRow) => set(rows.map((r, k) => (k === i ? row : r)));
  return (
    <>
      <datalist id={listId}>
        {names.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {rows.map((row, i) => (
        <ArmouryRowFields
          key={i}
          n={i + 1}
          row={row}
          listId={listId}
          onChange={(next) => change(i, next)}
          onRemove={() => set(rows.filter((_, k) => k !== i))}
        />
      ))}
      <div className="flex items-center justify-between gap-3">
        {rows.length < ARMOURY_TYPES_MAX ? (
          <Button variant="outline" size="sm" onClick={() => set([...rows, blankArmouryRow()])}>
            {t('organizer.armoury.stock.add')}
          </Button>
        ) : (
          <span />
        )}
        <p className="text-xs text-muted">{armouryCountWords(rows, t)}</p>
      </div>
    </>
  );
}

/** A weapon's name and count on `FormField` (known-deviations D6), and its remove button. */
function ArmouryRowFields(props: {
  n: number;
  row: ArmouryRow;
  listId: string;
  onChange: (row: ArmouryRow) => void;
  onRemove: () => void;
}) {
  const { n, row, onChange } = props;
  const { t } = useI18n();
  const weapon = t('organizer.armoury.stock.weapon', { n });
  return (
    <div className="grid grid-cols-[1fr_6rem_auto] items-end gap-3" data-armoury-row={n}>
      <FormField
        label={weapon}
        list={props.listId}
        maxLength={ARMOURY_NAME_MAX}
        value={row.name}
        onChange={(e) => onChange({ ...row, name: e.target.value })}
      />
      <FormField
        label={t('organizer.armoury.stock.count')}
        aria-label={t('organizer.armoury.stock.countOf', { weapon })}
        type="number"
        min={1}
        max={ARMOURY_COUNT_MAX}
        value={row.count}
        onChange={(e) => onChange({ ...row, count: e.target.value })}
      />
      <Button
        variant="outline"
        size="sm"
        aria-label={t('organizer.armoury.stock.remove', { weapon })}
        onClick={props.onRemove}
      >
        ×
      </Button>
    </div>
  );
}
