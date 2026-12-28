'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { StatusBadge } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { BackLink } from '@/components/BackLink';
import { detailLine, type ReportDetail } from './report-detail';

interface ReportSection {
  key: string;
  severity: 'ok' | 'attention';
  count: number;
  details: ReportDetail[];
}

interface Report {
  sections: ReportSection[];
  needsAttention: boolean;
}

interface FeedbackSummary {
  totalResponses: number;
  /** null: too few anonymous answers, and the average would give a rating away. */
  averageRating: number | null;
  segments: Array<{ role: string; responses: number; averageRating: number }>;
  comments: Array<{ rating: number | null; comment: string; attributedTo: string | null }>;
}

function useReport(eventId: string): { report: Report | null; loading: boolean } {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (signal: AbortSignal) => {
      // Leaves the report null on a refusal; the page says it could not load
      // rather than rendering an all-clear it did not receive.
      const r = await apiRequest<Report>(
        getPublicApiUrl(),
        `/api/v1/events/${eventId}/post-event-report`,
        { signal },
      );
      if (r.ok) setReport(r.data);
      if (!signal.aborted) setLoading(false);
    },
    [eventId],
  );

  // Deferred off the effect body — setState inside one cascades renders and the
  // repo lints it at max-warnings 0.
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => {
      controller.abort();
    };
  }, [load]);

  return { report, loading };
}

function useFeedback(eventId: string): FeedbackSummary | null {
  const [summary, setSummary] = useState<FeedbackSummary | null>(null);

  const load = useCallback(
    async (signal: AbortSignal) => {
      // Silence beats a false empty state.
      const r = await apiRequest<FeedbackSummary>(
        getPublicApiUrl(),
        `/api/v1/events/${eventId}/feedback`,
        { signal },
      );
      if (r.ok) setSummary(r.data);
    },
    [eventId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => {
      controller.abort();
    };
  }, [load]);

  return summary;
}

/** The average, or why there is none. */
function FeedbackHeadline({ summary }: { summary: FeedbackSummary }) {
  const { t } = useI18n();
  const { averageRating: average, totalResponses: count } = summary;
  return average === null
    ? t('organizer.debrief.feedback.headlineTooFew', { count })
    : t('organizer.debrief.feedback.headline', { average, count });
}

/**
 * What people said. Names appear only where the author ticked the box that told
 * them the organiser would see it; everything else is unattributed. The
 * API folds the roles it cannot show without naming somebody into "other".
 */
function FeedbackPanel({ summary }: { summary: FeedbackSummary }) {
  const { t } = useI18n();

  if (summary.totalResponses === 0) {
    return (
      <div className="rounded-lg border border-border bg-surface p-4">
        <h2 className="font-display font-semibold text-foreground">
          {t('organizer.debrief.feedback.title')}
        </h2>
        <p className="mt-1 text-xs text-muted">{t('organizer.debrief.feedback.empty')}</p>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display font-semibold text-foreground">
          {t('organizer.debrief.feedback.title')}
        </h2>
        <span className="text-sm font-semibold text-foreground">
          <FeedbackHeadline summary={summary} />
        </span>
      </div>
      <ul className="mt-2 space-y-1">
        {summary.segments.map((segment) => (
          <li key={segment.role} className="text-xs text-foreground-secondary">
            {t(`organizer.debrief.feedback.roles.${segment.role}`)}: {segment.responses} ·{' '}
            {segment.averageRating}
          </li>
        ))}
      </ul>
      {summary.comments.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-border pt-3">
          {summary.comments.map((entry, index) => (
            <li key={index} className="text-xs text-foreground-secondary">
              <span className="font-semibold">
                {entry.attributedTo ?? t('organizer.debrief.feedback.anonymous')}
              </span>{' '}
              {entry.rating !== null && `(${entry.rating}) `}— {entry.comment}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SectionCard({ section }: { section: ReportSection }) {
  const { t } = useI18n();

  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display font-semibold text-foreground">
          {t(`organizer.debrief.sections.${section.key}`)}
        </h2>
        <StatusBadge
          semantic={section.severity === 'attention' ? 'paused' : 'done'}
          surface="light"
        >
          {String(section.count)}
        </StatusBadge>
      </div>
      <p className="mt-1 text-xs text-muted">{t(`organizer.debrief.hints.${section.key}`)}</p>
      {section.details.length > 0 && (
        <ul className="mt-2 space-y-1">
          {section.details.map((detail) => {
            const line = detailLine(section.key, detail, t);
            return (
              <li key={line} className="text-xs text-foreground-secondary">
                {line}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * The event, after the fact.
 *
 * Every section renders even at zero: an absent section reads as "not checked",
 * which is the opposite of the reassurance a clean report is supposed to give.
 */
export function PostEventReport({ slug, eventId }: { slug: string; eventId: string }) {
  const { t } = useI18n();

  const { report, loading } = useReport(eventId);
  const feedback = useFeedback(eventId);

  return (
    <main className="mx-auto max-w-3xl px-4 py-6">
      <BackLink href={`/org/${slug}/events/${eventId}`} label={t('organizer.debrief.back')} />
      <h1 className="mt-2 font-display text-2xl font-bold sm:text-3xl">
        {t('organizer.debrief.title')}
      </h1>
      <p className="mt-1 text-sm text-foreground-secondary">{t('organizer.debrief.subtitle')}</p>

      {loading && <p className="mt-6 text-sm text-muted">{t('organizer.debrief.loading')}</p>}
      {!loading && !report && (
        <p className="mt-6 text-sm text-danger">{t('organizer.debrief.loadError')}</p>
      )}

      {report && (
        <>
          <p className="mt-4 text-sm font-semibold text-foreground">
            {report.needsAttention
              ? t('organizer.debrief.headlineAttention')
              : t('organizer.debrief.headlineClean')}
          </p>
          <div className="mt-4 space-y-3">
            {report.sections.map((section) => (
              <SectionCard key={section.key} section={section} />
            ))}
          </div>
          {feedback && (
            <div className="mt-3">
              <FeedbackPanel summary={feedback} />
            </div>
          )}
          {/* The clock detail is not rebuilt here — it has its own report, and a
              second derivation would drift from it. */}
          <Link
            href={`/org/${slug}/events/${eventId}/clock`}
            className="mt-4 inline-block text-sm font-semibold text-accent"
          >
            {t('organizer.debrief.openClockReport')}
          </Link>
        </>
      )}
    </main>
  );
}
