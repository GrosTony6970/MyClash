'use client';

import { useEffect, useRef } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { shownPresentationText, type PresentationTextRow } from '@myclash/types/presentation';
import {
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  RowActionButton,
} from '@myclash/ui';

/** One literal key per source: the page's word map reads them. */
const SOURCE_WORD: Record<PresentationTextRow['source'], string> = {
  profile: 'admin.orgPersons.bigScreen.fromProfile',
  event: 'admin.orgPersons.bigScreen.forEvent',
  hidden: 'admin.orgPersons.bigScreen.hidden',
};

interface Presses {
  /** The buttons are off: a press is out, or the Event is archived (`closedReason`). */
  closed: boolean;
  closedReason: string | undefined;
  /** The Person whose "Hide" or "Use the profile's text" was pressed last. */
  pressed: string | null;
  onChange: (row: PresentationTextRow) => void;
  onChoose: (row: PresentationTextRow, source: 'hidden' | 'profile') => void;
}

/** One row a Fighter; no row, no table. */
export function PresentationTextsTable({
  rows,
  ...presses
}: { rows: PresentationTextRow[] } & Presses) {
  const { t } = useI18n();
  if (rows.length === 0) return null;
  return (
    <DataTable>
      <DataTableHead>
        <DataTableCell as="th" scope="col">
          {t('admin.orgPersons.colName')}
        </DataTableCell>
        <DataTableCell as="th" scope="col">
          {t('admin.orgPersons.colClub')}
        </DataTableCell>
        <DataTableCell as="th" scope="col">
          {t('admin.orgPersons.bigScreen.colText')}
        </DataTableCell>
        <DataTableCell as="th" scope="col" className="whitespace-nowrap">
          {t('admin.orgPersons.bigScreen.colSource')}
        </DataTableCell>
        <DataTableCell as="th" scope="col" className="text-right">
          {t('admin.orgPersons.colActions')}
        </DataTableCell>
      </DataTableHead>
      <tbody>
        {rows.map((row) => (
          <TextRow key={row.personId} row={row} {...presses} />
        ))}
      </tbody>
    </DataTable>
  );
}

function TextRow({ row, ...presses }: { row: PresentationTextRow } & Presses) {
  const { t } = useI18n();
  const shown = shownPresentationText(row);
  return (
    <DataTableRow>
      <DataTableCell>
        <span className="block font-medium text-foreground">{row.name}</span>
        <span className="block text-xs text-muted">{row.tournamentNames.join(', ')}</span>
      </DataTableCell>
      <DataTableCell>{row.clubName ?? '—'}</DataTableCell>
      <DataTableCell className="min-w-48 max-w-md [overflow-wrap:anywhere]">
        {shown === null ? (
          <span className="italic text-muted">{t('admin.orgPersons.bigScreen.none')}</span>
        ) : (
          <span className="font-medium text-foreground">{shown}</span>
        )}
      </DataTableCell>
      <DataTableCell className="whitespace-nowrap">{t(SOURCE_WORD[row.source])}</DataTableCell>
      <DataTableCell>
        <RowPresses row={row} {...presses} />
      </DataTableCell>
    </DataTableRow>
  );
}

/**
 * A press closes its own button, then takes it away: the focus goes to the row's first button, which
 * every row keeps, once the answer is there. Not when the reader has gone elsewhere meanwhile.
 */
function useFocusKept(pressed: boolean, closed: boolean) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pressed || closed) return;
    const at = document.activeElement;
    if (at === document.body || box.current?.contains(at)) {
      box.current?.querySelector('button')?.focus();
    }
  }, [pressed, closed]);
  return box;
}

/** Only what would change the row: no "Hide" on a hidden one, no profile's text on one that has it. */
function RowPresses({
  row,
  closed,
  closedReason,
  pressed,
  onChange,
  onChoose,
}: { row: PresentationTextRow } & Presses) {
  const { t } = useI18n();
  const press = { disabled: closed, title: closedReason, className: 'whitespace-nowrap' };
  const box = useFocusKept(pressed === row.personId, closed);
  return (
    <div ref={box} className="flex flex-wrap justify-end gap-2">
      <RowActionButton {...press} onClick={() => onChange(row)}>
        {t('admin.orgPersons.bigScreen.change')}
      </RowActionButton>
      {row.source !== 'hidden' && (
        <RowActionButton {...press} onClick={() => onChoose(row, 'hidden')}>
          {t('admin.orgPersons.bigScreen.hide')}
        </RowActionButton>
      )}
      {row.source !== 'profile' && (
        <RowActionButton {...press} onClick={() => onChoose(row, 'profile')}>
          {t('admin.orgPersons.bigScreen.useProfile')}
        </RowActionButton>
      )}
    </div>
  );
}
