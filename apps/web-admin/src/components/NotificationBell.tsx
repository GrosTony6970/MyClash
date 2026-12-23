'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import type {
  BellCounts,
  NotificationSource,
  NotificationsSummary,
} from '../hooks/useNotificationsSummary';

/** The bell's lines, in their order. `href: null` = a count with no page of its own. */
const SOURCES: ReadonlyArray<{ source: NotificationSource; href: string | null }> = [
  { source: 'reviewQueue', href: '/admin/review-queue' },
  { source: 'profileClaims', href: '/admin/global-persons/pending-claims' },
  { source: 'penaltyRulesets', href: '/admin/rulesets/penalty' },
  { source: 'scoringRulesets', href: '/admin/rulesets/scoring' },
  { source: 'safetyReports', href: '/admin/fightbook-flags' },
  { source: 'aiFindings', href: '/admin/data-quality' },
  { source: 'broadcastFailures', href: null },
  { source: 'aiScanCrashes', href: '/admin/data-quality' },
];

/** Closes on an outside click and on Escape. */
function useClose(open: boolean, rootRef: RefObject<HTMLDivElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close();
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') close();
    }
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, rootRef, close]);
}

/** Inline bell glyph — keeps the shell self-contained, no new icon dep. */
function BellGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
      aria-hidden="true"
    >
      <path d="M18 16v-5a6 6 0 1 0-12 0v5l-2 2v1h16v-1l-2-2z" />
      <path d="M10 21a2 2 0 0 0 4 0" />
    </svg>
  );
}

/** One line: its count, or that it was not read, or not whole. Null when nothing waits there. */
function BellRow({
  source,
  href,
  summary,
  onNavigate,
}: {
  source: NotificationSource;
  href: string | null;
  summary: NotificationsSummary;
  onNavigate: () => void;
}) {
  const { t } = useI18n();
  const count = summary[source] ?? null;
  const words = !summary.notRead.includes(source)
    ? String(count)
    : count === null
      ? t('admin.notifications.notRead')
      : t('admin.notifications.notReadWhole', { count });
  const content = (
    <div className="flex items-center justify-between px-4 py-2 text-sm text-foreground hover:bg-background">
      <span>{t(`admin.notifications.source.${source}`)}</span>
      <span className="inline-flex min-w-[1.5rem] items-center justify-center rounded-full bg-background px-2 py-0.5 text-xs font-bold text-foreground">
        {words}
      </span>
    </div>
  );
  return (
    <li>
      {href ? (
        <Link href={href} onClick={onNavigate}>
          {content}
        </Link>
      ) : (
        content
      )}
    </li>
  );
}

function BellRows({
  summary: counts,
  onNavigate,
}: {
  summary: BellCounts;
  onNavigate: () => void;
}) {
  const { t } = useI18n();
  const summary = typeof counts === 'object' ? counts : null;
  const rows = summary
    ? SOURCES.filter(({ source }) => summary[source] || summary.notRead.includes(source))
    : [];
  if (!summary || rows.length === 0) {
    return (
      <div className="px-4 py-6 text-center text-sm text-muted">
        {summary ? `${t('admin.notifications.allClear')} ✓` : t('admin.notifications.nothingRead')}
      </div>
    );
  }
  return (
    <ul className="py-1">
      {rows.map((row) => (
        <BellRow key={row.source} {...row} summary={summary} onNavigate={onNavigate} />
      ))}
    </ul>
  );
}

/** The closed bell, with its pill: the total, or "?" when nothing waits in what was read. */
function BellButton({
  summary,
  open,
  dismissedUntil,
  onToggle,
}: {
  summary: BellCounts;
  open: boolean;
  dismissedUntil: number;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const counts = typeof summary === 'object' ? summary : null;
  const total = counts?.total ?? 0;
  const unknown = summary === 'not read' || (total === 0 && (counts?.notRead.length ?? 0) > 0);
  // eslint-disable-next-line react-hooks/purity -- Date.now() gates a transient "recently dismissed" badge; exact freshness on render is intentional and harmless
  const showBadge = (total > 0 || unknown) && Date.now() > dismissedUntil;
  const displayCount = total > 9 ? t('admin.notifications.count9Plus') : String(total);
  // The label replaces the pill for a screen reader, so it says the same.
  const state = unknown
    ? t('admin.notifications.notRead')
    : total > 0
      ? t('admin.notifications.pendingCount', { count: total })
      : null;
  const name = t('admin.notifications.bellAriaLabel');
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={state ? `${name}: ${state}` : name}
      aria-expanded={open}
      aria-haspopup="menu"
      className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-muted transition-colors hover:border-muted"
    >
      <BellGlyph />
      {showBadge && (
        <span
          data-testid="bell-badge"
          className="absolute -right-1 -top-1 inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-danger px-1.5 text-[10px] font-bold text-danger-foreground"
        >
          {unknown ? '?' : displayCount}
        </span>
      )}
    </button>
  );
}

function BellMenu({
  summary,
  onClose,
  onMarkSeen,
}: {
  summary: BellCounts;
  onClose: () => void;
  onMarkSeen: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      role="menu"
      className="absolute right-0 z-40 mt-2 w-80 rounded-md border border-border bg-surface shadow-lg"
    >
      <div className="border-b border-border px-4 py-2 text-xs font-semibold uppercase tracking-wider text-muted">
        {t('admin.notifications.dropdownTitle')}
      </div>
      <BellRows summary={summary} onNavigate={onClose} />
      <div className="flex items-center justify-between border-t border-border px-4 py-2">
        <button
          type="button"
          onClick={onMarkSeen}
          title={t('admin.notifications.markSeenHint')}
          className="text-xs font-semibold text-muted hover:text-foreground"
        >
          {t('admin.notifications.markSeen')}
        </button>
        <span className="text-[10px] text-muted">{t('admin.notifications.markSeenHint')}</span>
      </div>
    </div>
  );
}

/**
 * Header bell with a red total-pill + dropdown listing each pending source. "Mark seen" is
 * local-only; a server-side per-user ack flag is a separate sprint (documented in the dropdown
 * footer hint).
 *
 * A source the API could not read says so, here and on the closed bell ("?"), and so does a first
 * read that failed: a bell with no pill means that nothing waits (operator ruling 1619).
 */
export function NotificationBell({ summary }: { summary: BellCounts }) {
  const [open, setOpen] = useState(false);
  const [dismissedUntil, setDismissedUntil] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useClose(open, rootRef, close);

  function markSeen() {
    // Local-only dismiss for ~5 minutes; the next poll re-surfaces anything still pending.
    setDismissedUntil(Date.now() + 5 * 60_000);
    close();
  }

  return (
    <div ref={rootRef} className="relative">
      <BellButton
        summary={summary}
        open={open}
        dismissedUntil={dismissedUntil}
        onToggle={() => setOpen((v) => !v)}
      />
      {open && <BellMenu summary={summary} onClose={close} onMarkSeen={markSeen} />}
    </div>
  );
}
