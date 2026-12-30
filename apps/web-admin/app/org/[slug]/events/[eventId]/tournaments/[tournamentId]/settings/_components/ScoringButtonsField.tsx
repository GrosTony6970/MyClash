'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { BUTTON_POINTS, pointsValid } from '../../../_shared/display-form';

/** The keys of a button that hold its points: one for a clean button, two for an afterblow. */
type PointsKey<B> = {
  [K in keyof B]: B[K] extends number ? K : never;
}[keyof B] &
  keyof typeof BUTTON_POINTS;

/** The keys of a button that hold a target's name: one for a clean button, two for an afterblow. */
type NameKey<B> = Extract<keyof B, 'label' | 'defenderLabel'>;

interface Props<B> {
  legend: string;
  /** Said under the legend, above the buttons. */
  note?: ReactNode;
  buttons: B[];
  onChange: (next: B[]) => void;
  /** The name columns, in order, each with its header. */
  names: Array<{ key: NameKey<B>; header: string }>;
  /** The points columns, in order, each with its header. */
  points: Array<{ key: PointsKey<B>; header: string }>;
  /** What "Add" puts at the end of the list. */
  blank: B;
  addLabel: string;
}

/**
 * One list of the pad's scoring buttons on the Scoring pad tab, the clean ones or the afterblow
 * ones: the names of its targets, its points, whether the pad shows it, and Remove. A column header names
 * a column on screen; each control carries its own name, with the button's number, for a screen
 * reader.
 */
export function ScoringButtonsField<B extends { label: string; visible: boolean }>({
  legend,
  note,
  buttons,
  onChange,
  names,
  points,
  blank,
  addLabel,
}: Props<B>) {
  const { t } = useI18n();
  const set = (at: number, change: Partial<B>) =>
    onChange(buttons.map((button, i) => (i === at ? { ...button, ...change } : button)));
  const onPad = t('organizer.tournaments.settings.buttonOnPadHeader');
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-foreground-secondary">{legend}</legend>
      {note}
      {buttons.length > 0 && (
        <Headers
          names={names.map((name) => name.header)}
          points={points.map((p) => p.header)}
          onPad={onPad}
        />
      )}
      {buttons.map((button, i) => (
        <ButtonRow
          key={i}
          n={i + 1}
          button={button}
          names={names}
          points={points}
          onPad={onPad}
          onChange={(change) => set(i, change)}
          onRemove={() => onChange(buttons.filter((_, j) => j !== i))}
        />
      ))}
      <button
        type="button"
        onClick={() => onChange([...buttons, blank])}
        className="text-xs text-foreground-secondary hover:underline"
      >
        {addLabel}
      </button>
    </fieldset>
  );
}

/** The column headers. */
function Headers({ names, points, onPad }: { names: string[]; points: string[]; onPad: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted">
      {names.map((header) => (
        <span key={header} className="min-w-0 flex-1">
          {header}
        </span>
      ))}
      {points.map((header) => (
        <span key={header} className="w-16">
          {header}
        </span>
      ))}
      <span className="w-14 text-center">{onPad}</span>
      {/* An invisible spacer mirrors the trailing Remove, so each header sits over its field. */}
      <span aria-hidden className="invisible w-14" />
    </div>
  );
}

function ButtonRow<B extends { label: string; visible: boolean }>({
  n,
  button,
  names,
  points,
  onPad,
  onChange,
  onRemove,
}: {
  /** The button's place in its list, from 1: it tells the rows apart in the controls' names. */
  n: number;
  button: B;
  names: Props<B>['names'];
  points: Props<B>['points'];
  onPad: string;
  onChange: (change: Partial<B>) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <NameFields n={n} button={button} names={names} onChange={onChange} />
        <PointsFields n={n} button={button} points={points} onChange={onChange} />
        <span className="flex w-14 justify-center">
          <input
            type="checkbox"
            aria-label={t('organizer.fieldNames.buttonColumn', { n, column: onPad })}
            checked={button.visible}
            onChange={(e) => onChange({ visible: e.target.checked } as Partial<B>)}
          />
        </span>
        <button
          type="button"
          onClick={onRemove}
          className="w-14 text-xs text-danger hover:underline"
        >
          {t('admin.orgTournaments.remove')}
        </button>
      </div>
      <RefusedPoints button={button} points={points} />
    </div>
  );
}

/** A button's points, one field per column. */
function PointsFields<B>({
  n,
  button,
  points,
  onChange,
}: {
  n: number;
  button: B;
  points: Props<B>['points'];
  onChange: (change: Partial<B>) => void;
}) {
  const { t } = useI18n();
  return points.map(({ key, header }) => (
    <input
      key={String(key)}
      type="number"
      min={BUTTON_POINTS[key].min}
      max={BUTTON_POINTS[key].max}
      step={1}
      aria-invalid={!pointsValid(key, button[key] as number)}
      aria-label={t('organizer.fieldNames.buttonColumn', { n, column: header })}
      value={button[key] as number}
      onChange={(e) => onChange({ [key]: Number(e.target.value) } as Partial<B>)}
      className="w-16 rounded-md border border-border px-3 py-2 text-sm"
    />
  ));
}

/** Why the Save waits: one line for each field whose points the server would refuse. */
function RefusedPoints<B>({ button, points }: { button: B; points: Props<B>['points'] }) {
  const { t } = useI18n();
  return points
    .filter(({ key }) => !pointsValid(key, button[key] as number))
    .map(({ key, header }) => (
      <p key={String(key)} role="alert" className="text-[11px] text-danger">
        {t('organizer.tournaments.settings.buttonPointsInvalid', {
          column: header,
          ...BUTTON_POINTS[key],
        })}
      </p>
    ));
}

/** The names of a button's targets, one field per column. */
function NameFields<B>({
  n,
  button,
  names,
  onChange,
}: {
  n: number;
  button: B;
  names: Props<B>['names'];
  onChange: (change: Partial<B>) => void;
}) {
  const { t } = useI18n();
  return names.map(({ key, header }) => (
    <input
      key={String(key)}
      aria-label={t('organizer.fieldNames.buttonColumn', { n, column: header })}
      maxLength={40}
      value={button[key] as string}
      onChange={(e) => onChange({ [key]: e.target.value } as Partial<B>)}
      className="min-w-0 flex-1 rounded-md border border-border px-3 py-2 text-sm"
      placeholder={t('organizer.tournaments.settings.buttonNamePlaceholder')}
    />
  ));
}
