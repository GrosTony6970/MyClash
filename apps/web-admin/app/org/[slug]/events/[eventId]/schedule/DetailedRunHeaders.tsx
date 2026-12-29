'use client';

import { Fragment } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import {
  accentClassFor,
  accentInkClassFor,
  tintBgClassFor,
  tintBorderClassFor,
  NameButton,
} from '@myclash/ui';
import { POOL_HEADER_SPAN } from './pool-header-layout';
import type { DragPayload } from './drag-payload';
import type { HeaderRunGroup } from './schedule-types';

/**
 * One tinted band + bold strip per contiguous same-pool / same-bracket-round
 * run on a lice ("Pool 1", "Semi-finals", …).
 *
 * Separating a match — another lice, a gap of a row or more that is not the
 * Pool's rest, another fight wedged in — splits the run, so each cluster keeps
 * its own header and the header's drag and clear scope to just that cluster.
 *
 * The Pool's own rest inside the run is drawn, labelled with its length, in
 * the rows it leaves empty: an unmarked hole reads as a missing bout.
 *
 * The band is `pointer-events: none` on purpose: it covers the fights inside
 * the run, and without that the operator could no longer drag an individual
 * card out. The strip re-enables them for itself.
 */

interface Props {
  groups: HeaderRunGroup[];
  rowFor: (slot: number) => number;
  /** Opens the run's window, as its pencil in the Blocks view. Null: the board is read only. */
  onEditRun: ((group: HeaderRunGroup) => void) | null;
  onClearRun: (group: HeaderRunGroup) => void;
  onDragStart: (payload: DragPayload) => void;
  onDragEnd: () => void;
}

type Translate = ReturnType<typeof useI18n>['t'];

/** What the strip is, and what can be done with it. */
const hintOf = (group: HeaderRunGroup, t: Translate): string => {
  const key =
    group.matchCount === 1
      ? 'organizer.schedulePage.grid.runHeaderHintSingular'
      : 'organizer.schedulePage.grid.runHeaderHintPlural';
  const name = [group.label, group.tournamentName].filter(Boolean).join(' - ');
  return `${name} ${t(key, { count: group.matchCount })}`;
};

export function DetailedRunHeaders({
  groups,
  rowFor,
  onEditRun,
  onClearRun,
  onDragStart,
  onDragEnd,
}: Props) {
  const { t } = useI18n();
  return (
    <>
      {groups.map((group) => {
        // The header sits in its own reserved rows ABOVE the run's first match
        // (`rowFor` already carries this run's shift). The band wraps both.
        const matchRowStart = rowFor(group.startSlot);
        const headerRowStart = matchRowStart - POOL_HEADER_SPAN;
        const bandRowEnd = rowFor(group.endSlot);
        return (
          <Fragment key={group.key}>
            <div
              aria-hidden="true"
              className={[
                'pointer-events-none rounded-md border-2 border-dashed',
                tintBgClassFor(group.tournamentColor),
                tintBorderClassFor(group.tournamentColor),
              ].join(' ')}
              style={{
                gridColumn: group.liceIndex + 2,
                gridRow: `${headerRowStart} / ${bandRowEnd}`,
                margin: '1px',
                opacity: 0.45,
                zIndex: 5,
              }}
            />
            {group.rests.map((rest) => (
              <div
                key={rest.startSlot}
                className="pointer-events-none flex items-center justify-center overflow-hidden border-y border-dashed border-border bg-surface text-xs font-semibold text-foreground-secondary"
                style={{
                  gridColumn: group.liceIndex + 2,
                  gridRow: `${rowFor(rest.startSlot)} / ${rowFor(rest.endSlot)}`,
                  marginLeft: '1px',
                  marginRight: '1px',
                  zIndex: 6,
                }}
              >
                <span className="truncate px-2">
                  {t('organizer.schedulePage.grid.poolRest', { minutes: rest.minutes })}
                </span>
              </div>
            ))}
            {/* The strip the operator drags to move the whole run. It carries a
                bracketRound payload — a plain matchIds group — so the drop lands
                on the existing group-drop path, which re-fans pools and rounds
                alike. */}
            <div
              draggable
              onDragStart={() =>
                onDragStart({ kind: 'bracketRound', key: group.key, matchIds: group.matchIds })
              }
              onDragEnd={onDragEnd}
              title={onEditRun === null ? undefined : hintOf(group, t)}
              className={[
                'flex items-center justify-between gap-1 rounded-t-md border border-b-0 px-3 py-2 text-sm font-bold shadow-sm cursor-grab active:cursor-grabbing hover:shadow-md transition-shadow',
                accentClassFor(group.tournamentColor),
                tintBorderClassFor(group.tournamentColor),
                accentInkClassFor(group.tournamentColor),
              ].join(' ')}
              style={{
                gridColumn: group.liceIndex + 2,
                gridRow: `${headerRowStart} / ${matchRowStart}`,
                marginLeft: '1px',
                marginRight: '1px',
                zIndex: 12,
                pointerEvents: 'auto',
              }}
            >
              {/* hover:text-accent would vanish on the solid strip: the ink stays the strip's own. */}
              <NameButton
                inDragged
                disabled={onEditRun === null}
                onClick={() => onEditRun?.(group)}
                className="truncate hover:text-inherit"
              >
                {group.label}
                {group.tournamentName ? ` - ${group.tournamentName}` : ''}
              </NameButton>
              <span className="text-xs opacity-90">· {group.matchCount}</span>
              {onEditRun !== null && (
                <button
                  type="button"
                  aria-label={t('organizer.schedulePage.blockGrid.unscheduleAria', {
                    label: group.label,
                  })}
                  title={t('organizer.schedulePage.blockGrid.unscheduleTitle')}
                  onClick={() => onClearRun(group)}
                  className="rounded px-1 text-xs leading-none hover:bg-foreground/20"
                >
                  ✕
                </button>
              )}
            </div>
          </Fragment>
        );
      })}
    </>
  );
}
