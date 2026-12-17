'use client';

import { useRef } from 'react';
import type { useI18n } from '@myclash/next-i18n/client';
import {
  TEAM_DRAW_MAX_PEOPLE,
  type DrawCandidate,
  type DrawCandidates,
} from '@myclash/types/team-view';
import { Button, DataTable, DataTableCell, DataTableHead, DataTableRow } from '@myclash/ui';
import { previewOf, sentIds, type DrawForm } from '../team-draw-form';
import type { useDrawForm } from '../useTeamDraw';

type Translate = ReturnType<typeof useI18n>['t'];

/**
 * The sentence above the list (slice 5): no team size, nobody left to draw, no weapon, or ratings
 * that could not be read. Never a list in name order that looks sorted by rating in silence.
 */
export function DrawNotice(props: { list: DrawCandidates; tooMany: boolean; t: Translate }) {
  const { list, t } = props;
  return (
    <>
      <ListNotice list={list} t={t} />
      {props.tooMany && (
        <p role="status" className="text-sm font-medium text-warning" data-testid="draw-too-many">
          {t('organizer.teams.draw.tooMany', { max: TEAM_DRAW_MAX_PEOPLE })}
        </p>
      )}
    </>
  );
}

function ListNotice(props: { list: DrawCandidates; t: Translate }) {
  const { list, t } = props;
  const key =
    list.size === null
      ? 'organizer.teams.draw.noSize'
      : list.people.length === 0
        ? 'organizer.teams.draw.empty'
        : list.weapon === null
          ? 'organizer.teams.draw.noWeapon'
          : list.ratingsRead
            ? null
            : 'organizer.teams.draw.notRead';
  if (key === null) return null;
  return (
    <p role="status" className="text-sm font-medium text-warning" data-testid="draw-notice">
      {t(key)}
    </p>
  );
}

/** "18 ticked → 6 teams of 3", and who stays out. */
export function DrawPreview(props: { form: DrawForm; size: number | null; t: Translate }) {
  const { form, size, t } = props;
  if (size === null) return null;
  const { teams, leftOver } = previewOf(form, size);
  const ticked = sentIds(form).length;
  const out =
    form.mode === 'order'
      ? 'organizer.teams.draw.leftOverOrder'
      : 'organizer.teams.draw.leftOverRandom';
  return (
    <p className="text-sm text-foreground" data-testid="draw-preview">
      {t('organizer.teams.draw.preview', { ticked, teams, size })}
      {leftOver > 0 && ` ${t(out, { count: leftOver })}`}
    </p>
  );
}

interface RowProps {
  person: DrawCandidate;
  at: number;
  last: number;
  ticked: boolean;
  t: Translate;
  onTick: (on: boolean) => void;
  onMove: (to: number) => void;
  onDragStart: () => void;
  onDrop: () => void;
}

/** One Person: her place, her tick, her club, her rating, and "Move up" / "Move down". */
function CandidateRow(props: RowProps) {
  const { person, at, last, ticked, t } = props;
  const { name } = person;
  return (
    <DataTableRow
      draggable
      onDragStart={(e) => {
        // Firefox starts no drag without data.
        e.dataTransfer?.setData('text/plain', person.personId);
        props.onDragStart();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={props.onDrop}
      data-testid="draw-row"
    >
      <DataTableCell className="w-12 cursor-grab text-foreground-secondary">
        <span className="mr-1 text-muted" aria-hidden="true">
          ⋮⋮
        </span>
        {at + 1}
      </DataTableCell>
      <DataTableCell className="font-medium text-foreground">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={ticked}
            onChange={(e) => props.onTick(e.target.checked)}
          />
          {name}
        </label>
      </DataTableCell>
      <DataTableCell className="text-foreground-secondary">{person.clubLabel ?? '—'}</DataTableCell>
      <DataTableCell className="tabular-nums">{person.rating ?? '—'}</DataTableCell>
      <DataTableCell className="whitespace-nowrap text-right">
        <MoveButtons name={name} at={at} last={last} t={t} onMove={props.onMove} />
      </DataTableCell>
    </DataTableRow>
  );
}

/** "Move up" and "Move down": the drag's keyboard way. */
function MoveButtons(props: {
  name: string;
  at: number;
  last: number;
  t: Translate;
  onMove: (to: number) => void;
}) {
  const { name, at, last, t } = props;
  const up = useRef<HTMLButtonElement>(null);
  const down = useRef<HTMLButtonElement>(null);
  // A move to the top (or the bottom) disables the button pressed, and a disabled button loses the
  // focus to the page: the row's other button takes it first. The row is keyed by the Person, so
  // both buttons move with her.
  const move = (to: number, other: HTMLButtonElement | null) => {
    if (to === 0 || to === last) other?.focus();
    props.onMove(to);
  };
  return (
    <>
      <Button
        ref={up}
        size="sm"
        variant="ghost"
        disabled={at === 0}
        aria-label={t('organizer.teams.draw.moveUp', { name })}
        onClick={() => move(at - 1, down.current)}
      >
        ↑
      </Button>
      <Button
        ref={down}
        size="sm"
        variant="ghost"
        disabled={at === last}
        aria-label={t('organizer.teams.draw.moveDown', { name })}
        onClick={() => move(at + 1, up.current)}
      >
        ↓
      </Button>
    </>
  );
}

const COLUMNS = [
  'organizer.teams.draw.colOrder',
  'organizer.teams.draw.colName',
  'organizer.teams.draw.colClub',
  'organizer.teams.draw.colRating',
] as const;

function DrawListHead(props: { t: Translate }) {
  return (
    <DataTableHead>
      {COLUMNS.map((key) => (
        <DataTableCell key={key} as="th" scope="col">
          {props.t(key)}
        </DataTableCell>
      ))}
      <DataTableCell as="th" scope="col" className="text-right">
        {props.t('organizer.teams.draw.colMove')}
      </DataTableCell>
    </DataTableHead>
  );
}

/**
 * The list in the order shown, each row ticked or not, moved by drag (native `draggable`, as the
 * waiting list) or, for the keyboard, by its two buttons.
 */
export function DrawList(props: {
  list: DrawCandidates;
  draft: ReturnType<typeof useDrawForm>;
  t: Translate;
}) {
  const { list, draft, t } = props;
  const dragFrom = useRef<number | null>(null);
  const byId = new Map(list.people.map((person) => [person.personId, person]));
  const rows = draft.form.order.flatMap((personId) => byId.get(personId) ?? []);
  if (rows.length === 0) return null;
  return (
    <DataTable>
      <DrawListHead t={t} />
      <tbody>
        {rows.map((person, at) => (
          <CandidateRow
            key={person.personId}
            person={person}
            at={at}
            last={rows.length - 1}
            ticked={draft.form.ticked.has(person.personId)}
            t={t}
            onTick={(on) => draft.tick(person.personId, on)}
            onMove={(to) => draft.move(at, to)}
            onDragStart={() => {
              dragFrom.current = at;
            }}
            onDrop={() => {
              if (dragFrom.current !== null) draft.move(dragFrom.current, at);
              dragFrom.current = null;
            }}
          />
        ))}
      </tbody>
    </DataTable>
  );
}
