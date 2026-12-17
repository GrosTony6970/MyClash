'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button } from '@myclash/ui';
import {
  armouryKey,
  type ArmouryWeapon,
  type CallSeat,
  type RackLine,
} from '@myclash/types/armoury';
import type { Translate } from '../armoury-words';
import { faceOf, fighterWords, initiativeWords } from '../call-rows';
import type { RollAction, SeatRef } from '../useArmoury';

const refOf = ({ matchId, teamId, number }: CallSeat): SeatRef => ({ matchId, teamId, number });

/**
 * One initiative face typed: a number field and "Save". A face out of 1 to 20 is refused in the
 * field with its sentence and sends nothing; the browser's own check is off (`noValidate`), as it
 * speaks the browser's language, not the page's.
 */
export function FaceForm({
  label,
  saveLabel,
  initial,
  onSave,
  t,
}: {
  label: string;
  saveLabel: string;
  initial?: number;
  onSave: (face: number) => void;
  t: Translate;
}) {
  const [text, setText] = useState(initial === undefined ? '' : String(initial));
  const [wrong, setWrong] = useState(false);
  const said = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const face = faceOf(text);
    setWrong(face === null);
    if (face !== null) onSave(face);
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={20}
        aria-label={label}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? said : undefined}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setWrong(false);
        }}
        className="w-16 rounded-md border border-border px-2 py-1 text-sm text-foreground"
      />
      <Button type="submit" size="sm" variant="secondary" aria-label={saveLabel}>
        {t('organizer.armoury.seat.save')}
      </Button>
      {wrong && (
        <p id={said} role="alert" className="w-full text-xs text-danger">
          {t('organizer.armoury.typed.range')}
        </p>
      )}
    </form>
  );
}

/**
 * The initiative cell while the organiser types (call 8): her faces so far, and a field for the
 * next one, so a tie is typed again as it was rolled. A typed face is a `typed-initiative` press.
 */
export function TypedInitiative({
  seat,
  onRoll,
  t,
}: {
  seat: CallSeat;
  onRoll: (action: RollAction) => void;
  t: Translate;
}) {
  const name = fighterWords(seat, t);
  return (
    <div className="flex flex-col gap-1">
      {seat.initiative.length > 0 && <span>{initiativeWords(seat, t)}</span>}
      <FaceForm
        // A face saved comes back as one more face: the field starts empty again.
        key={seat.initiative.length}
        label={t('organizer.armoury.typed.initiativeOf', { name })}
        saveLabel={t('organizer.armoury.typed.saveInitiative', { name })}
        onSave={(face) => onRoll({ kind: 'typed-initiative', seat: refOf(seat), face })}
        t={t}
      />
    </div>
  );
}

/**
 * The weapon cell while the organiser types: a type of the stock and "Save", a `set` press. A
 * type given past its count is kept (call 6), and the row says so. A list that sent on every
 * change would send one weapon per arrow key (Chrome on Windows changes a closed list on each).
 */
export function TypedWeapon({
  seat,
  stock,
  rack,
  onRoll,
  t,
}: {
  seat: CallSeat;
  stock: readonly ArmouryWeapon[];
  rack: readonly RackLine[];
  onRoll: (action: RollAction) => void;
  t: Translate;
}) {
  const [weapon, setWeapon] = useState(seat.weapon ?? '');
  const name = fighterWords(seat, t);
  const held = seat.weapon === null ? null : armouryKey(seat.weapon);
  const over = rack.some((line) => armouryKey(line.name) === held && line.left < 0);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (weapon !== '' && weapon !== seat.weapon) {
      onRoll({ kind: 'set', seat: refOf(seat), weapon });
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <StockSelect
        label={t('organizer.armoury.typed.weaponOf', { name })}
        none={seat.weapon === null ? t('organizer.armoury.typed.noWeapon') : null}
        {...{ stock, weapon, setWeapon }}
      />
      <Button
        type="submit"
        size="sm"
        variant="secondary"
        aria-label={t('organizer.armoury.typed.saveWeapon', { name })}
      >
        {t('organizer.armoury.seat.save')}
      </Button>
      {over && seat.weapon && (
        <p className="w-full text-xs text-danger">
          {t('organizer.armoury.typed.over', { weapon: seat.weapon })}
        </p>
      )}
    </form>
  );
}

/** The stock's types in a list; "No weapon" first while she holds none. */
function StockSelect(props: {
  label: string;
  none: string | null;
  stock: readonly ArmouryWeapon[];
  weapon: string;
  setWeapon: (weapon: string) => void;
}) {
  return (
    <select
      aria-label={props.label}
      value={props.weapon}
      onChange={(e) => props.setWeapon(e.target.value)}
      className="rounded-md border border-border px-2 py-1 text-sm text-foreground"
    >
      {props.none !== null && <option value="">{props.none}</option>}
      {props.stock.map((w) => (
        <option key={w.name} value={w.name}>
          {w.name}
        </option>
      ))}
    </select>
  );
}
