'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CollapsibleSection, StatusBadge } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import {
  isOutstanding,
  readinessFixHref,
  readinessLabelKey,
  readinessMark,
  readinessMessageKey,
  readinessSemantic,
  type ReadinessCheck,
  type ReadinessLevel,
  type ReadinessReport,
} from '../readiness-copy';
import { buildStartOfDay, tournamentTag } from '../start-of-day';

interface Props {
  report: ReadinessReport | null;
  error: string | null;
  slug: string;
  eventId: string;
}

/**
 * The pre-flight checklist for an event: what still stands between it and
 * running, grouped event-level first and then per tournament.
 *
 * Rows are shown at every level, cleared ones included. A checklist that hides
 * what passed cannot be read as "I have checked everything" — the green rows
 * are the reassurance, and their absence would leave the organiser wondering
 * whether the check ran at all.
 *
 * It is open until the event is ready (UX U18, U19: folded, nobody opened it), and folds by itself
 * once nothing is outstanding or the event is over. The organiser's own fold wins. The next step
 * stands above it either way.
 */
export function ReadinessPanel({ report, error, slug, eventId }: Props) {
  const [chosen, setChosen] = useState<boolean | null>(null);

  if (error) {
    return (
      <section className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
        {error}
      </section>
    );
  }
  if (!report) return null;
  const over = report.eventStatus === 'completed' || report.eventStatus === 'archived';
  const open = chosen ?? (!over && report.checks.some(isOutstanding));

  return (
    <section className="rounded-lg border border-border bg-surface p-4 shadow-sm">
      {!over && <NextStep report={report} slug={slug} eventId={eventId} />}
      <CollapsibleSection
        open={open}
        onToggle={() => setChosen(!open)}
        header={<PanelHeader report={report} />}
        bodyClassName="mt-4"
      >
        <ReadinessGroups report={report} slug={slug} eventId={eventId} />
      </CollapsibleSection>
    </section>
  );
}

/**
 * The one thing to do next (UX U19): the first row with work left, in the order Start of day works
 * them down, for each stage waits for the one above it.
 */
function NextStep({
  report,
  slug,
  eventId,
}: {
  report: ReadinessReport;
  slug: string;
  eventId: string;
}) {
  const { t } = useI18n();
  const check = buildStartOfDay(report).find((stage) => stage.current)?.checks[0];
  const href = check && readinessFixHref(check, slug, eventId);
  if (!check || !href) return null;
  const tournament = tournamentTag(report, check);
  return (
    <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border pb-4 text-sm">
      <span className="font-semibold text-foreground">
        {t('organizer.readiness.next', {
          step: [t(readinessLabelKey(check)), tournament].filter(Boolean).join(' · '),
        })}
      </span>
      <span className="min-w-0 flex-1 text-foreground-secondary">
        {t(readinessMessageKey(check), check.values ?? {})}
      </span>
      <Link
        href={href}
        className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-accent-foreground hover:bg-accent-hover"
      >
        {t('organizer.readiness.goThere')}
      </Link>
    </p>
  );
}

/**
 * Rendered inside the disclosure's toggle button, so everything here also spells
 * out the button's accessible name. `w-full` because the button nests its header
 * in a `flex-1` span — without it the chip would not reach the right edge.
 */
function PanelHeader({ report }: { report: ReadinessReport }) {
  const { t } = useI18n();
  const outstanding = report.checks.filter(isOutstanding).length;
  return (
    <div className="flex w-full flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
          {t('organizer.readiness.title')}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {outstanding === 0
            ? t('organizer.readiness.allClear')
            : t('organizer.readiness.outstanding', { count: outstanding })}
        </p>
      </div>
      <ReadinessChip level={report.worst} />
    </div>
  );
}

/** Event-level rows first, then one group per tournament that has any. */
function ReadinessGroups({
  report,
  slug,
  eventId,
}: {
  report: ReadinessReport;
  slug: string;
  eventId: string;
}) {
  const { t } = useI18n();
  const groups: Array<{ id: string; title: string; checks: ReadinessCheck[] }> = [
    {
      id: 'event',
      title: t('organizer.readiness.eventLevel'),
      checks: report.checks.filter((check) => check.tournamentId === null),
    },
    ...report.tournaments.map((tournament) => ({
      id: tournament.id,
      title: tournament.name,
      checks: report.checks.filter((check) => check.tournamentId === tournament.id),
    })),
  ];

  return (
    <>
      {groups
        .filter((group) => group.checks.length > 0)
        .map((group) => (
          <ReadinessGroup
            key={group.id}
            title={group.title}
            checks={group.checks}
            slug={slug}
            eventId={eventId}
          />
        ))}
    </>
  );
}

/** The roll-up chip, driven by the worst level anywhere in the checklist. */
export function ReadinessChip({ level }: { level: ReadinessLevel }) {
  const { t } = useI18n();
  return (
    <StatusBadge semantic={readinessSemantic(level)} size="lg" className="w-fit">
      {t(`organizer.readiness.level.${level}`)}
    </StatusBadge>
  );
}

function ReadinessGroup({
  title,
  checks,
  slug,
  eventId,
}: {
  title: string;
  checks: ReadinessCheck[];
  slug: string;
  eventId: string;
}) {
  return (
    <div className="mt-4 first:mt-0">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-foreground-secondary">
        {title}
      </h3>
      <ul className="divide-y divide-border rounded-md border border-border">
        {checks.map((check) => (
          <ReadinessRow
            key={`${check.tournamentId ?? 'event'}-${check.key}`}
            check={check}
            slug={slug}
            eventId={eventId}
          />
        ))}
      </ul>
    </div>
  );
}

/**
 * One check, as every surface renders it.
 *
 * Exported because the start-of-day view shows the same rows in a different
 * ORDER — the dot, the label, the level-specific message and the Fix link are
 * one decision about how a check reads, and a second copy would drift from this
 * one the first time a level's wording changed.
 */
export function ReadinessRow({
  check,
  slug,
  eventId,
  tournamentName,
}: {
  check: ReadinessCheck;
  slug: string;
  eventId: string;
  /** Shown beside the label where rows of several Tournaments share one list (Start of day). */
  tournamentName?: string;
}) {
  const { t } = useI18n();
  const href = readinessFixHref(check, slug, eventId);
  const message = t(readinessMessageKey(check), check.values ?? {});
  const outstanding = isOutstanding(check);

  // A row with work left is flagged and its Fix link is a button; a cleared row stays quiet, so
  // the eye lands on the problems. The message is in the secondary ink: the muted one fails
  // contrast on the flag's wash (known-deviations D35).
  return (
    <li
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm ${
        readinessMark(check.level).rowClassName
      }`}
    >
      <LevelMark level={check.level} />
      <span className={`text-foreground ${outstanding ? 'font-semibold' : 'font-medium'}`}>
        {t(readinessLabelKey(check))}
      </span>
      {tournamentName && (
        <StatusBadge semantic="pending" size="sm">
          {tournamentName}
        </StatusBadge>
      )}
      <span
        className={`min-w-0 flex-1 ${outstanding ? 'text-foreground-secondary' : 'text-muted'}`}
      >
        {message}
      </span>
      {href && <RowAction href={href} outstanding={outstanding} />}
    </li>
  );
}

/** "Fix" as a button on a row with work left; a plain "View" link on a cleared one. */
function RowAction({ href, outstanding }: { href: string; outstanding: boolean }) {
  const { t } = useI18n();
  return (
    <Link
      href={href}
      className={`flex-shrink-0 text-xs font-semibold text-accent ${
        outstanding
          ? 'rounded border border-accent px-2 py-0.5 hover:bg-accent hover:text-accent-foreground'
          : 'hover:underline'
      }`}
    >
      {outstanding ? t('organizer.readiness.fix') : t('organizer.readiness.view')}
    </Link>
  );
}

/**
 * Level is carried by an aria-labelled mark whose glyph differs per level, so
 * the severity does not rest on telling amber from red. Exported for the
 * publish dialog, which lists the same checks.
 */
export function LevelMark({ level }: { level: ReadinessLevel }) {
  const { t } = useI18n();
  const mark = readinessMark(level);
  return (
    <span
      className={`inline-flex h-[1.125rem] w-[1.125rem] flex-shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-bold leading-none ${mark.markClassName}`}
      role="img"
      aria-label={t(`organizer.readiness.level.${level}`)}
    >
      <span aria-hidden="true">{mark.glyph}</span>
    </span>
  );
}
