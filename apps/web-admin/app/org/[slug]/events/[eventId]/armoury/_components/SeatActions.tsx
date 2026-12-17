'use client';

import { useState } from 'react';
import { Button, Modal } from '@myclash/ui';
import type { ArmouryWeapon, CallRoll, CallSeat } from '@myclash/types/armoury';
import type { Translate } from '../armoury-words';
import { fighterWords } from '../call-rows';
import { seatRefOf as refOf, type RollAction } from '../useArmoury';
import { FixInitiative } from './FixInitiative';
import { usePressBusy } from './press-busy';

interface ActionProps {
  seat: CallSeat;
  onRoll: (action: RollAction) => void;
  t: Translate;
}

/**
 * A row's corrections (spec call 5; rulings 1409, 1420, 1423): "Roll again" (her weapon back on
 * the rack first) and "Exchange" with another Fighter of the call, once she holds a weapon; "Set
 * by hand" on every row, a type of the stock, kept even past its count (the rack then shows it
 * below zero); "Fix" once she has an initiative face.
 */
export function SeatActions({
  seats,
  stock,
  rolls,
  ...props
}: ActionProps & {
  /** The call's Fighters: the ones with a weapon can exchange with her. */
  seats: readonly CallSeat[];
  stock: readonly ArmouryWeapon[];
  /** The call's rolls: "Fix" names the roll it corrects. */
  rolls: readonly CallRoll[];
}) {
  const { seat, onRoll, t } = props;
  const busy = usePressBusy();
  return (
    <div className="flex flex-wrap gap-2">
      {seat.weapon && (
        <>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => onRoll({ kind: 'weapon', seats: [refOf(seat)] })}
          >
            {t('organizer.armoury.seat.rollAgain')}
          </Button>
          <ExchangeButton {...props} others={seats.filter((o) => o.key !== seat.key && o.weapon)} />
        </>
      )}
      <SetButton {...props} stock={stock} />
      {seat.initiative.length > 0 && <FixInitiative {...props} rolls={rolls} />}
    </div>
  );
}

/** "Exchange": her weapon and another Fighter's swap. */
function ExchangeButton({ seat, onRoll, t, others }: ActionProps & { others: CallSeat[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={others.length === 0}
        onClick={() => setOpen(true)}
      >
        {t('organizer.armoury.seat.exchange')}
      </Button>
      <PickDialog
        open={open}
        title={t('organizer.armoury.seat.exchangeTitle', { name: fighterWords(seat, t) })}
        label={t('organizer.armoury.seat.exchangeWith')}
        options={others.map((o) => ({
          value: o.key,
          label: `${fighterWords(o, t)} · ${o.teamName} · ${o.weapon}`,
        }))}
        onSave={(key) => {
          const other = others.find((o) => o.key === key);
          if (other) onRoll({ kind: 'exchange', seats: [refOf(seat), refOf(other)] });
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
        t={t}
      />
    </>
  );
}

/** "Set by hand": a type of the stock. */
function SetButton({ seat, onRoll, t, stock }: ActionProps & { stock: readonly ArmouryWeapon[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={stock.length === 0}
        onClick={() => setOpen(true)}
      >
        {t('organizer.armoury.seat.set')}
      </Button>
      <PickDialog
        open={open}
        title={t('organizer.armoury.seat.setTitle', { name: fighterWords(seat, t) })}
        label={t('organizer.armoury.seat.setWeapon')}
        options={stock.map((w) => ({ value: w.name, label: w.name }))}
        onSave={(weapon) => {
          onRoll({ kind: 'set', seat: refOf(seat), weapon });
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
        t={t}
      />
    </>
  );
}

/** A dialog with one choice in a list, and "Save". */
function PickDialog(props: {
  open: boolean;
  title: string;
  label: string;
  options: { value: string; label: string }[];
  onSave: (value: string) => void;
  onClose: () => void;
  t: Translate;
}) {
  const { options, t } = props;
  const busy = usePressBusy();
  const [value, setValue] = useState('');
  const chosen = options.some((o) => o.value === value) ? value : (options[0]?.value ?? '');
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={props.title}
      footer={
        <>
          <Button variant="secondary" onClick={props.onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={chosen === '' || busy} onClick={() => props.onSave(chosen)}>
            {t('organizer.armoury.seat.save')}
          </Button>
        </>
      }
    >
      <label className="flex flex-col gap-1 text-sm text-foreground-secondary">
        {props.label}
        <select
          value={chosen}
          onChange={(e) => setValue(e.target.value)}
          className="w-full rounded-md border border-border px-3 py-2 text-sm text-foreground"
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    </Modal>
  );
}
