'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@myclash/ui';
import {
  armouryKey,
  queueOf,
  type ArmouryCallView,
  type ArmouryWeapon,
  type CallSeat,
  type RackLine,
} from '@myclash/types/armoury';
import type { Translate } from '../armoury-words';
import { faceOf, fighterWords, initiativeWords } from '../call-rows';
import { turnOf } from '../fighter-turn';
import { seatRefOf, type RollAction } from '../useArmoury';
import { usePressBusy } from './press-busy';

/** The two typed fields of a row. */
export type TypedField = 'initiative' | 'weapon';

/** A typed field's mark: the focus finds the next one by it. */
const typedMark = (seat: CallSeat, field: TypedField) => `${seat.key}:${field}`;

/**
 * The Fighter a typist goes to next: for a face, the one `turnOf` names (the next by order with
 * none, else a tie to roll again); for a weapon, the first of the queue with none.
 */
function nextToType(call: ArmouryCallView, field: TypedField): CallSeat | null {
  if (field === 'weapon') return queueOf(call.seats).find((s) => s.weapon === null) ?? null;
  const turn = turnOf(call);
  return turn.step === 'initiative' ? turn.seat : null;
}

/**
 * Typing the dice keeps the keyboard's place. A saved face or weapon comes back with the call: her
 * row sorts again and her field is new, so the focus would fall to the page. THE RACE: the focus
 * moves when the next call lands (the press's answer, or a read that came first), to the field of
 * the Fighter to type next. Returns the mark to set before the press is sent.
 */
export function useTypedFocus(call: ArmouryCallView): (field: TypedField) => void {
  const next = useRef<TypedField | null>(null);
  useEffect(() => {
    const field = next.current;
    if (field === null) return;
    next.current = null;
    const seat = nextToType(call, field);
    if (seat) {
      document.querySelector<HTMLElement>(`[data-typed="${typedMark(seat, field)}"]`)?.focus();
    }
  }, [call]);
  return (field) => {
    next.current = field;
  };
}

/** A face field's text, its fault, and its submit: a face of 1 to 20 is saved, else said wrong. */
function useFace(initial: number | undefined, onSave: (face: number) => void) {
  const [text, setText] = useState(initial === undefined ? '' : String(initial));
  const [wrong, setWrong] = useState(false);
  const type = (next: string) => {
    setText(next);
    setWrong(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const face = faceOf(text);
    setWrong(face === null);
    if (face !== null) onSave(face);
  };
  return { text, type, wrong, submit };
}

/**
 * One initiative face typed: a number field and "Save". A face out of 1 to 20 is refused in the
 * field with its sentence and sends nothing; the browser's own check is off (`noValidate`), as it
 * speaks the browser's language, not the page's. "Save" waits while a press is out.
 */
export function FaceForm({
  label,
  saveLabel,
  initial,
  mark,
  onSave,
  t,
}: {
  label: string;
  saveLabel: string;
  initial?: number;
  /** The field's `data-typed` mark, on the board. */
  mark?: string;
  onSave: (face: number) => void;
  t: Translate;
}) {
  const busy = usePressBusy();
  const { text, type, wrong, submit } = useFace(initial, onSave);
  const said = useId();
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
        data-typed={mark}
        value={text}
        onChange={(e) => type(e.target.value)}
        className="w-16 rounded-md border border-border px-2 py-1 text-sm text-foreground"
      />
      <Button type="submit" size="sm" variant="secondary" aria-label={saveLabel} disabled={busy}>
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
        mark={typedMark(seat, 'initiative')}
        onSave={(face) => onRoll({ kind: 'typed-initiative', seat: seatRefOf(seat), face })}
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
  const busy = usePressBusy();
  const [weapon, setWeapon] = useState(seat.weapon ?? '');
  const name = fighterWords(seat, t);
  const held = seat.weapon === null ? null : armouryKey(seat.weapon);
  const over = rack.some((line) => armouryKey(line.name) === held && line.left < 0);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (weapon !== '' && weapon !== seat.weapon) {
      onRoll({ kind: 'set', seat: seatRefOf(seat), weapon });
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <StockSelect
        label={t('organizer.armoury.typed.weaponOf', { name })}
        none={t('organizer.armoury.typed.noWeapon')}
        mark={typedMark(seat, 'weapon')}
        {...{ seat, stock, weapon, setWeapon }}
      />
      <Button
        type="submit"
        size="sm"
        variant="secondary"
        disabled={busy}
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

/**
 * The stock's types in a list: "No weapon" first while she holds none, and her own weapon when its
 * type has left the stock (Review Focus 1), so the list shows what she holds.
 */
function StockSelect(props: {
  label: string;
  none: string;
  mark: string;
  seat: CallSeat;
  stock: readonly ArmouryWeapon[];
  weapon: string;
  setWeapon: (weapon: string) => void;
}) {
  const held = props.seat.weapon;
  const gone = held !== null && !props.stock.some((w) => armouryKey(w.name) === armouryKey(held));
  return (
    <select
      aria-label={props.label}
      data-typed={props.mark}
      value={props.weapon}
      onChange={(e) => props.setWeapon(e.target.value)}
      className="rounded-md border border-border px-2 py-1 text-sm text-foreground"
    >
      {held === null && <option value="">{props.none}</option>}
      {gone && <option value={held}>{held}</option>}
      {props.stock.map((w) => (
        <option key={w.name} value={w.name}>
          {w.name}
        </option>
      ))}
    </select>
  );
}
