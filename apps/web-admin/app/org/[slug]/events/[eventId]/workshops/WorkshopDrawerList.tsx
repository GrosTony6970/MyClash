'use client';

import type { BoardWorkshop } from '@myclash/schedule-core';
import { formatInZone, localeToBcp47, type AppLocale } from '@myclash/time';
import { statusLabel } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { drawerDragPayload, writeDrag, type DrawerEntry } from './workshop-drawer';

interface Props<W extends BoardWorkshop & { category?: string | null; level?: string | null }> {
  entries: Array<DrawerEntry<W>>;
  timezone: string;
  readOnly: boolean;
  /** A session was pressed: its roster opens, as from its card on the grid. */
  onOpen: (workshopId: string, sessionId: string) => void;
  /** A drag began, carrying `span` slots: the grid's drop shadow takes that height. */
  onDragStart: (span: number) => void;
  onDragEnd: () => void;
}

/** What makes an entry draggable: the same for a Workshop and for one of its sessions. */
interface Drag {
  draggable: boolean;
  onDragStart: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
}

/**
 * The board drawer's list (operator ruling 524): every Workshop, which a drag adds a session of,
 * and under it each of its sessions the board cannot draw, which a drag places.
 */
export function WorkshopDrawerList<W extends BoardWorkshop>({
  entries,
  timezone,
  readOnly,
  onOpen,
  onDragStart,
  onDragEnd,
}: Props<W>) {
  const { t } = useI18n();
  if (entries.length === 0) {
    return <p className="text-xs text-muted">{t('organizer.workshopsPage.board.noWorkshops')}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {entries.map((entry) => {
        const drag: Drag = {
          draggable: !readOnly,
          onDragStart: (e) => {
            const payload = drawerDragPayload(entry);
            onDragStart(payload.span);
            writeDrag(e.dataTransfer, payload);
          },
          onDragEnd,
        };
        return entry.kind === 'session' ? (
          <UnplacedSessionItem
            key={entry.session.id}
            // A cancelled session is not placed: it stays put, struck through (ruling 526).
            drag={entry.session.cancelled ? { ...drag, draggable: false } : drag}
            onOpen={() => onOpen(entry.workshop.id, entry.session.id)}
            title={entry.workshop.title}
            startsAt={entry.session.startsAt}
            timezone={timezone}
            cancelled={entry.session.cancelled === true}
          />
        ) : (
          <WorkshopItem
            key={entry.workshop.id}
            drag={drag}
            workshop={entry.workshop}
            sessions={entry.sessions}
          />
        );
      })}
    </div>
  );
}

/** A session's start with its date: it may be on no day of the Event. */
const dateAndTime = (iso: string, timezone: string, locale: AppLocale) =>
  formatInZone(
    iso,
    timezone,
    { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' },
    localeToBcp47(locale),
  );

/** A session the board cannot draw: a drag places it, a press opens its roster. */
function UnplacedSessionItem({
  drag,
  onOpen,
  title,
  startsAt,
  timezone,
  cancelled,
}: {
  drag: Drag;
  onOpen: () => void;
  title: string;
  startsAt: string | null;
  timezone: string;
  cancelled: boolean;
}) {
  const { t, locale } = useI18n();
  return (
    <div
      {...drag}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onOpen();
      }}
      className={`ml-3 rounded-lg border border-dashed border-warning bg-surface px-3 py-1.5 text-xs text-foreground-secondary shadow-sm ${cancelled ? 'opacity-60' : 'cursor-grab hover:border-accent'}`}
      title={title}
    >
      <span className={cancelled ? 'line-through' : undefined}>
        {startsAt
          ? t('organizer.workshopsPage.board.unplacedSession', {
              when: dateAndTime(startsAt, timezone, locale),
            })
          : t('organizer.workshopsPage.board.unplacedSessionNoTime')}
      </span>
      {cancelled && (
        <span className="ml-1 font-semibold">
          · {statusLabel('workshopSession', 'cancelled', t)}
        </span>
      )}
    </div>
  );
}

/** A Workshop: a drag adds a session of it. */
function WorkshopItem({
  drag,
  workshop: w,
  sessions,
}: {
  drag: Drag;
  workshop: BoardWorkshop & { category?: string | null; level?: string | null };
  sessions: number;
}) {
  const { t } = useI18n();
  const details =
    [w.category, w.level].filter(Boolean).join(' · ') ||
    (w.durationMinutes != null
      ? t('organizer.workshopsPage.board.minutesShort', { min: w.durationMinutes })
      : '—');
  return (
    <div
      {...drag}
      className="cursor-grab rounded-lg border border-border bg-surface px-3 py-2 text-sm shadow-sm hover:border-accent"
      title={w.title}
    >
      <span className="block truncate font-medium text-foreground">{w.title}</span>
      <span className="text-xs text-muted">{details}</span>
      {sessions > 0 && (
        <span className="block text-xs text-muted">
          {t('organizer.workshopsPage.board.sessionsCount', { count: sessions })}
        </span>
      )}
    </div>
  );
}
