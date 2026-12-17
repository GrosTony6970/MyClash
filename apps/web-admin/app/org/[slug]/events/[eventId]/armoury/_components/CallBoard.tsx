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
  rackIsEmpty,
  rackOf,
  tiedSeats,
  type ArmouryCallView,
  type CallSeat,
  type RackLine,
} from '@myclash/types/armoury';
import type { Translate } from '../armoury-words';
import { fighterWords, initiativeWords, weaponPressWords } from '../call-rows';
import type { RollAction } from '../useArmoury';
import { SeatActions } from './SeatActions';

/**
 * What "Roll for everyone" rolls now (ruling 1407): the initiative while a Fighter has none or a
 * tie stands (the server breaks the ties in the same press), then the weapons while a Fighter has
 * none and the rack holds one; else nothing.
 */
export function nextStepOf(call: ArmouryCallView, rack: readonly RackLine[]) {
  if (call.seats.some((s) => s.initiative.length === 0) || tiedSeats(call.seats).length > 0) {
    return 'initiative' as const;
  }
  if (call.seats.some((s) => s.weapon === null) && !rackIsEmpty(rack)) return 'weapon' as const;
  return null;
}

/**
 * Steps 2 and 3 of a call (spec "An Armoury call"): the Fighters in queue order, with their
 * initiative, the faces of their last weapon press and their weapon; a "tied" mark on a tie that
 * stands (plan point 4); the rack, a count below zero in the danger tone; "Roll for everyone",
 * "Done", and each row's corrections. A closed call still shows and can be corrected.
 */
export function CallBoard({
  call,
  number,
  busy,
  onRoll,
  onClose,
  t,
}: {
  call: ArmouryCallView;
  /** Its place among the Tournament's calls, from 1. */
  number: number;
  /** A press is out: "Roll for everyone" waits for its answer. */
  busy: boolean;
  onRoll: (action: RollAction) => void;
  onClose: () => void;
  t: Translate;
}) {
  const held = call.seats.flatMap((s) => (s.weapon ? [s.weapon] : []));
  const rack = rackOf(call.stock, held);
  const next = nextStepOf(call, rack);
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-foreground">
          {t('organizer.armoury.page.callN', { n: number })}
        </h2>
        <div className="flex gap-2">
          <Button
            disabled={next === null || busy}
            loading={busy}
            onClick={() => next && onRoll({ kind: next, seats: 'all' })}
          >
            {t('organizer.armoury.board.rollAll')}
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
        <QueueTable call={call} onRoll={onRoll} t={t} />
      )}
      <RackList rack={rack} t={t} />
    </section>
  );
}

/** "Done": closes the call; its Fighters can still be corrected. */
function DoneButton({ onClose, t }: { onClose: () => void; t: Translate }) {
  return (
    <Button variant="secondary" onClick={onClose}>
      {t('organizer.armoury.board.done')}
    </Button>
  );
}

/** The Fighters in queue order, each with her corrections. */
function QueueTable({
  call,
  onRoll,
  t,
}: {
  call: ArmouryCallView;
  onRoll: (action: RollAction) => void;
  t: Translate;
}) {
  const tied = new Set(tiedSeats(call.seats).map((s) => s.key));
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
          />
        ))}
      </tbody>
    </DataTable>
  );
}

/** One Fighter: place, name (and "tied"), team, initiative, last weapon press, weapon. */
function QueueRow({
  call,
  seat,
  place,
  tied,
  onRoll,
  t,
}: {
  call: ArmouryCallView;
  seat: CallSeat;
  place: number;
  tied: boolean;
  onRoll: (action: RollAction) => void;
  t: Translate;
}) {
  return (
    <DataTableRow data-testid="call-row">
      <DataTableCell>{place}</DataTableCell>
      <DataTableCell>
        <span className="inline-flex items-center gap-2">
          {fighterWords(seat, t)}
          {tied && (
            <StatusBadge semantic="paused" size="sm">
              {t('organizer.armoury.board.tied')}
            </StatusBadge>
          )}
        </span>
      </DataTableCell>
      <DataTableCell>{seat.teamName}</DataTableCell>
      <DataTableCell>{initiativeWords(seat, t)}</DataTableCell>
      <DataTableCell>{weaponPressWords(call.rolls, seat, call.stock, t)}</DataTableCell>
      <DataTableCell>{seat.weapon}</DataTableCell>
      <DataTableCell>
        <SeatActions seat={seat} seats={call.seats} stock={call.stock} onRoll={onRoll} t={t} />
      </DataTableCell>
    </DataTableRow>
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
