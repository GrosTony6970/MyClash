'use client';

import {
  Button,
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  StatusBadge,
} from '@myclash/ui';
import {
  queueOf,
  tiedSeats,
  type ArmouryCallView,
  type CallSeat,
  type RackLine,
} from '@myclash/types/armoury';
import { useState, type ReactNode } from 'react';
import type { Translate } from '../armoury-words';
import { fighterWords, initiativeWords, weaponPressWords } from '../call-rows';
import { rackNow, turnOf } from '../fighter-turn';
import type { RollAction } from '../useArmoury';
import { FighterRoll } from './FighterRoll';
import { usePressBusy } from './press-busy';
import { SeatActions } from './SeatActions';
import { TypedInitiative, TypedWeapon, useTypedFocus } from './TypedDice';

interface BoardProps {
  call: ArmouryCallView;
  /** Its place among the Tournament's calls, from 1. */
  number: number;
  onRoll: (action: RollAction) => void;
  onClose: () => void;
  /** The page's notices, shown again over the full-screen roll. */
  notices: ReactNode;
  t: Translate;
}

/**
 * Steps 2 and 3 of a call (spec "An Armoury call"): the Fighters in queue order, with their
 * initiative, the faces of their last weapon press and their weapon; a "tied" mark on a tie that
 * stands (plan point 4); the rack, a count below zero in the danger tone; "Roll for everyone",
 * "Fighter by Fighter", "Type the dice" (the two columns become fields; typed and rolled rows mix
 * in one call, spec call 4), "Done", and each row's corrections. A closed call still shows and can
 * be corrected.
 */
export function CallBoard(props: BoardProps) {
  const { call, number, onRoll, onClose, t } = props;
  const [typing, setTyping] = useState(false);
  const focusNext = useTypedFocus(call);
  const onTyped = (action: RollAction) => {
    focusNext(action.kind === 'set' ? 'weapon' : 'initiative');
    onRoll(action);
  };
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-foreground">
          {t('organizer.armoury.page.callN', { n: number })}
        </h2>
        <div className="flex flex-wrap gap-2">
          <RollButtons {...props} />
          <Button variant="secondary" aria-pressed={typing} onClick={() => setTyping(!typing)}>
            {t('organizer.armoury.typed.open')}
          </Button>
          {call.closedAt === null && <DoneButton onClose={onClose} t={t} />}
        </div>
      </div>
      {call.closedAt !== null && (
        <p className="text-sm text-muted">{t('organizer.armoury.board.closed')}</p>
      )}
      {call.seats.length === 0 ? (
        <p className="text-sm text-muted">{t('organizer.armoury.board.empty')}</p>
      ) : (
        <QueueTable call={call} onTyped={typing ? onTyped : null} onRoll={onRoll} t={t} />
      )}
      <RackList rack={rackNow(call)} t={t} />
    </section>
  );
}

/**
 * "Roll for everyone" rolls what `turnOf` says comes next, for the whole queue (ruling 1407): the
 * initiative while a Fighter has none or a tie stands (the server breaks the ties in the same
 * press), then the weapons while a Fighter has none and the rack holds one; else nothing.
 * "Fighter by Fighter" rolls the same steps one Fighter at a time.
 */
function RollButtons({ call, onRoll, notices, t }: BoardProps) {
  const busy = usePressBusy();
  const turn = turnOf(call);
  return (
    <>
      <Button
        disabled={turn.step === 'done' || busy}
        loading={busy}
        onClick={() => turn.step !== 'done' && onRoll({ kind: turn.step, seats: 'all' })}
      >
        {t('organizer.armoury.board.rollAll')}
      </Button>
      <FighterRoll {...{ call, onRoll, notices, t }} />
    </>
  );
}

/**
 * "Done": closes the call; its Fighters can still be corrected. It waits while a press is out: a
 * close sent then could read the call before the press is saved, and its answer would hide hers.
 */
function DoneButton({ onClose, t }: { onClose: () => void; t: Translate }) {
  const busy = usePressBusy();
  return (
    <Button variant="secondary" disabled={busy} onClick={onClose}>
      {t('organizer.armoury.board.done')}
    </Button>
  );
}

/** The Fighters in queue order, each with her corrections. */
function QueueTable({
  call,
  onTyped,
  onRoll,
  t,
}: {
  call: ArmouryCallView;
  /** While the organiser types the dice: how a typed cell sends; else null. */
  onTyped: ((action: RollAction) => void) | null;
  onRoll: (action: RollAction) => void;
  t: Translate;
}) {
  const tied = new Set(tiedSeats(call.seats).map((s) => s.key));
  const rack = rackNow(call);
  const heads = [
    t('organizer.armoury.board.place'),
    t('organizer.armoury.board.fighter'),
    t('organizer.armoury.board.team'),
    t('organizer.armoury.board.initiative'),
    t('organizer.armoury.board.faces'),
    t('organizer.armoury.board.weapon'),
    t('organizer.armoury.board.corrections'),
  ];
  return (
    <DataTable>
      <DataTableHead>
        {heads.map((head) => (
          <th key={head} className="px-3 py-2">
            {head}
          </th>
        ))}
      </DataTableHead>
      <tbody>
        {queueOf(call.seats).map((seat, place) => (
          <QueueRow
            key={seat.key}
            {...{ call, seat, place: place + 1, tied: tied.has(seat.key), onRoll, t }}
            typed={onTyped && { rack, onTyped }}
          />
        ))}
      </tbody>
    </DataTable>
  );
}

/**
 * One Fighter: place, name (and "tied"), team, initiative, last weapon press, weapon. While the
 * organiser types (`typed`, else null) the initiative and the weapon are fields.
 */
function QueueRow({
  call,
  seat,
  place,
  tied,
  typed,
  onRoll,
  t,
}: {
  call: ArmouryCallView;
  seat: CallSeat;
  place: number;
  tied: boolean;
  typed: { rack: readonly RackLine[]; onTyped: (action: RollAction) => void } | null;
  onRoll: (action: RollAction) => void;
  t: Translate;
}) {
  return (
    <DataTableRow data-testid="call-row">
      <DataTableCell>{place}</DataTableCell>
      <DataTableCell>
        <FighterName {...{ seat, tied, t }} />
      </DataTableCell>
      <DataTableCell>{seat.teamName}</DataTableCell>
      <DataTableCell>
        {typed ? (
          <TypedInitiative {...{ seat, t }} onRoll={typed.onTyped} />
        ) : (
          initiativeWords(seat, t)
        )}
      </DataTableCell>
      <DataTableCell>{weaponPressWords(call.rolls, seat, call.stock, t)}</DataTableCell>
      <DataTableCell>
        <WeaponCell {...{ call, seat, typed, t }} />
      </DataTableCell>
      <DataTableCell>
        <SeatActions
          {...{ seat, onRoll, t }}
          seats={call.seats}
          stock={call.stock}
          rolls={call.rolls}
        />
      </DataTableCell>
    </DataTableRow>
  );
}

/** Her weapon; while the organiser types, a list of the stock and "Save". */
function WeaponCell({
  call,
  seat,
  typed,
  t,
}: {
  call: ArmouryCallView;
  seat: CallSeat;
  typed: { rack: readonly RackLine[]; onTyped: (action: RollAction) => void } | null;
  t: Translate;
}) {
  if (!typed) return seat.weapon;
  return (
    // A weapon saved comes back on her row: the list starts from it again.
    <TypedWeapon
      key={seat.weapon}
      {...{ seat, t }}
      onRoll={typed.onTyped}
      stock={call.stock}
      rack={typed.rack}
    />
  );
}

/** "Anna (1)", and the "tied" mark while her tie stands. */
function FighterName({ seat, tied, t }: { seat: CallSeat; tied: boolean; t: Translate }) {
  return (
    <span className="inline-flex items-center gap-2">
      {fighterWords(seat, t)}
      {tied && (
        <StatusBadge semantic="paused" size="sm">
          {t('organizer.armoury.board.tied')}
        </StatusBadge>
      )}
    </span>
  );
}

/** "Rack: Longsword 3 · Sidesword 2 · Rapier 0", a count below zero in the danger tone. */
function RackList({ rack, t }: { rack: readonly RackLine[]; t: Translate }) {
  if (rack.length === 0) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
      <span className="font-semibold text-foreground">{t('organizer.armoury.board.rack')}</span>
      <ul className="flex flex-wrap gap-x-4 gap-y-1" data-testid="rack">
        {rack.map((line) => (
          <li
            key={line.name}
            className={line.left < 0 ? 'text-danger' : 'text-foreground-secondary'}
          >
            {t('organizer.armoury.board.rackLine', { weapon: line.name, n: line.left })}
          </li>
        ))}
      </ul>
    </div>
  );
}
