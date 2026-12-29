'use client';

import { localeToBcp47 } from '@myclash/time';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import { Fragment, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { slugFromName, type CompensationReport, type CsvFormat } from '@myclash/types';
import { CompensationTopNav } from '../../../../../../src/components/CompensationTopNav';
import { useI18n } from '@myclash/next-i18n/client';
import {
  compensationToCsv,
  compensationToPrintHtml,
  type CompensationWords,
} from './compensation-export';
import { downloadCsv } from '@/lib/csv-file';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { refereeRoleName } from '@/lib/referee-role-name';
import { openPrintWindow } from '@/lib/print-window';
import { CsvExportMenu, nameOrUnknown, useToast } from '@myclash/ui';
import { useEventStatus } from '../_hooks/useEventStatus';

const PHASE_LABEL_KEYS: Record<string, string> = {
  pool: 'organizer.eventCompensation.phases.pool',
  swiss: 'organizer.eventCompensation.phases.swiss',
  bracket: 'organizer.eventCompensation.phases.bracket',
  finals: 'organizer.eventCompensation.phases.finals',
};

/** A referee_skills catalog entry, used to label breakdown rows by skill name. */
interface RefereeSkill {
  id: string;
  name: string;
}

interface PlanOption {
  id: string;
  name: string;
}

interface EventSettings {
  planId: string;
  planName: string;
  maxCompensationAmount: number | null;
  minCompensationAmount: number | null;
}

const slugify = (name: string) => slugFromName(name, 60) || 'plan';

export default function CompensationPage() {
  const { locale, t } = useI18n();
  const toast = useToast();
  const params = useParams<{ slug: string; eventId: string }>();
  const { slug, eventId } = params;
  const apiUrl = getPublicApiUrl();
  const { isReadOnly } = useEventStatus(eventId);

  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [settings, setSettings] = useState<EventSettings | null>(null);
  const [report, setReport] = useState<CompensationReport | null>(null);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [maxCap, setMaxCap] = useState('');
  const [minCap, setMinCap] = useState('');
  const [skills, setSkills] = useState<RefereeSkill[]>([]);
  const [savingSettings, setSavingSettings] = useState(false);
  const [loadingReport, setLoadingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  // No form until both are read: "select a plan" with empty limits, saved, replaced the stored ones.
  const [formRead, setFormRead] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      apiRequest<PlanOption[]>(apiUrl, '/api/v1/compensation-plans', {
        signal: controller.signal,
      }),
      apiRequest<EventSettings | null>(apiUrl, `/api/v1/events/${eventId}/compensation/settings`, {
        signal: controller.signal,
      }),
    ]).then(([plansRes, settingsRes]) => {
      if (plansRes.ok) setPlans(plansRes.data);
      if (settingsRes.ok && settingsRes.data) {
        const data = settingsRes.data;
        setSettings(data);
        setSelectedPlanId(data.planId);
        setMaxCap(data.maxCompensationAmount?.toString() ?? '');
        setMinCap(data.minCompensationAmount?.toString() ?? '');
      }
      setFormRead(plansRes.ok && settingsRes.ok);
      if (plansRes.ok && settingsRes.ok) setSettingsError(null);
      const failed = [plansRes, settingsRes].find((r) => !r.ok);
      if (failed && !failed.ok) {
        const message = failureMessage(failed, t, t('organizer.eventCompensation.loadPlansError'));
        if (message) setSettingsError(message);
      }
    });
    return () => controller.abort();
  }, [eventId, apiUrl, t, attempt]);

  // Referee-skills catalog for this event — labels breakdown rows by skill name
  // (a role is a referee_skills.id, incl. custom skills) instead of a raw ID.
  useEffect(() => {
    const controller = new AbortController();
    // Silent: without it the breakdown falls back to the raw skill id, which
    // the table already handles.
    void apiRequest<RefereeSkill[]>(apiUrl, `/api/v1/events/${eventId}/referee-skills`, {
      signal: controller.signal,
    }).then((r) => {
      if (r.ok) setSkills(r.data);
    });
    return () => controller.abort();
  }, [eventId, apiUrl]);

  useEffect(() => {
    if (!settings) return;
    void loadReport();
  }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadReport() {
    setLoadingReport(true);
    setError(null);
    try {
      const r = await apiRequest<CompensationReport>(
        apiUrl,
        `/api/v1/events/${eventId}/compensation/report`,
      );
      if (!r.ok) {
        const message = failureMessage(r, t, t('organizer.eventCompensation.loadReportError'));
        if (message) setError(message);
        return;
      }
      // A referee with no name is sent blank: worded once here, so the table, the CSV and
      // the print all say "Unknown referee", never an id.
      setReport({
        ...r.data,
        referees: r.data.referees.map((referee) => ({
          ...referee,
          displayName: nameOrUnknown(referee.displayName, 'referee', t),
        })),
      });
    } finally {
      setLoadingReport(false);
    }
  }

  async function saveSettings() {
    if (!selectedPlanId) return;
    setSavingSettings(true);
    setSettingsError(null);
    try {
      const r = await apiRequest<EventSettings>(
        apiUrl,
        `/api/v1/events/${eventId}/compensation/settings`,
        {
          method: 'PUT',
          body: {
            planId: selectedPlanId,
            maxCompensationAmount: maxCap ? parseFloat(maxCap) : null,
            minCompensationAmount: minCap ? parseFloat(minCap) : null,
          },
        },
      );
      if (!r.ok) {
        const message = failureMessage(r, t, t('organizer.eventCompensation.saveSettingsError'));
        if (message) setSettingsError(message);
        return;
      }
      setSettings(r.data);
      await loadReport();
    } finally {
      setSavingSettings(false);
    }
  }

  async function togglePaid(personId: string, paid: boolean) {
    const r = await apiRequest(
      apiUrl,
      `/api/v1/events/${eventId}/compensation/payments/${personId}`,
      { method: 'PATCH', body: { paid } },
    );
    if (!r.ok) {
      // The write had no success check at all, so a refused "mark as paid" left
      // the tick in place and the referee unpaid in the ledger. This is money.
      const message = failureMessage(r, t, t('organizer.eventCompensation.markPaidError'));
      if (message) setError(message);
      return;
    }
    // Optimistic update
    setReport((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        referees: prev.referees.map((r) =>
          r.personId === personId
            ? { ...r, paid, paidAt: paid ? new Date().toISOString() : null }
            : r,
        ),
      };
    });
  }

  function toggleExpand(personId: string) {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  }

  const phaseTokens = (referee: CompensationReport['referees'][number], phase: string) => {
    const total = referee.breakdown
      .filter((b) => b.phase === phase)
      .reduce((s, b) => s + b.subtotal, 0);
    return total > 0 ? total.toFixed(1) : '—';
  };

  const skillNameById: Record<string, string> = {};
  for (const s of skills) skillNameById[s.id] = s.name;

  // The file's and the print's words, in the reader's language (O20).
  const exportWords: CompensationWords = {
    headers: [
      t('organizer.csvColumns.referee'),
      t('organizer.csvColumns.poolTokens'),
      t('organizer.csvColumns.swissTokens'),
      t('organizer.csvColumns.bracketTokens'),
      t('organizer.csvColumns.finalsTokens'),
      t('organizer.csvColumns.totalTokens'),
      t('organizer.csvColumns.amountEur'),
      t('organizer.csvColumns.paid'),
    ],
    yes: t('organizer.csvColumns.yes'),
    no: t('organizer.csvColumns.no'),
    total: t('organizer.csvColumns.total'),
  };

  function exportCsv(format: CsvFormat) {
    if (!report || report.referees.length === 0) return;
    downloadCsv(
      `compensation-${slugify(report.planName)}.csv`,
      compensationToCsv(report, exportWords, format),
    );
  }

  function printReport() {
    if (!report || report.referees.length === 0) return;
    openPrintWindow(
      compensationToPrintHtml(
        t('organizer.eventCompensation.exportTitle', { plan: report.planName }),
        report,
        exportWords,
      ),
      () => toast.error(t('organizer.printWindow.popupBlocked')),
    );
  }

  const canExport = !!report && report.referees.length > 0;

  return (
    <main className="mx-auto p-8 max-w-[110rem]">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-muted mb-1">
        <OrgCrumb slug={slug} className="hover:text-foreground-secondary" />
        <span>/</span>
        <EventCrumb
          slug={slug}
          eventId={eventId}
          className="hover:text-foreground-secondary"
          fallback={t('organizer.eventCompensation.event')}
        />
        <span>/</span>
        <span className="text-foreground font-medium">
          {t('organizer.eventCompensation.breadcrumb')}
        </span>
      </div>
      <h1 className="font-display font-bold text-2xl sm:text-3xl mb-4">
        {t('organizer.eventCompensation.title')}
      </h1>
      <CompensationTopNav
        active="referees"
        basePath={`/org/${slug}/events/${eventId}/compensation`}
      />

      {/* Settings panel */}
      <div className="bg-background border border-border rounded-xl p-4 mb-6">
        <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground-secondary mb-3">
          {t('organizer.eventCompensation.settings')}
        </h2>
        {!formRead &&
          (settingsError ? (
            <ReadFailed message={settingsError} onRetry={() => setAttempt((n) => n + 1)} />
          ) : (
            <p className="text-sm text-muted">{t('common.loading')}</p>
          ))}
        {formRead && (
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <span className="block text-xs text-muted mb-1">
                {t('organizer.eventCompensation.compensationPlan')}
              </span>
              <select
                id="event-compensation-plan"
                aria-label={t('organizer.eventCompensation.compensationPlan')}
                value={selectedPlanId}
                onChange={(e) => setSelectedPlanId(e.target.value)}
                className="border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent bg-surface"
              >
                <option value="">{t('organizer.eventCompensation.selectPlan')}</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="block text-xs text-muted mb-1">
                {t('organizer.eventCompensation.minAmount')}
              </span>
              <input
                id="event-compensation-min"
                aria-label={t('organizer.eventCompensation.minAmount')}
                type="number"
                min="0"
                step="0.01"
                value={minCap}
                onChange={(e) => setMinCap(e.target.value)}
                placeholder={t('organizer.eventCompensation.noMinimum')}
                className="border border-border rounded-md px-3 py-2 text-sm w-28 focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <div>
              <span className="block text-xs text-muted mb-1">
                {t('organizer.eventCompensation.maxCap')}
              </span>
              <input
                id="event-compensation-cap"
                aria-label={t('organizer.eventCompensation.maxCap')}
                type="number"
                min="0"
                step="0.01"
                value={maxCap}
                onChange={(e) => setMaxCap(e.target.value)}
                placeholder={t('organizer.eventCompensation.noCap')}
                className="border border-border rounded-md px-3 py-2 text-sm w-28 focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <button
              onClick={() => void saveSettings()}
              disabled={!selectedPlanId || savingSettings || isReadOnly}
              title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
              className="bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold py-2 px-4 rounded-md text-sm transition-colors"
            >
              {savingSettings ? t('organizer.eventCompensation.saving') : t('actions.save')}
            </button>
          </div>
        )}
        {formRead && settingsError && <p className="text-xs text-danger mt-2">{settingsError}</p>}
      </div>

      {formRead && !settings && (
        <div className="bg-info/10 border border-info/30 text-info rounded-lg px-4 py-3 text-sm">
          {t('organizer.eventCompensation.selectPlanHelp')}
        </div>
      )}

      {error && (
        <div className="bg-danger/10 border border-danger/30 text-danger rounded-lg px-4 py-3 text-sm mb-4">
          {error}
        </div>
      )}

      {settings && (
        <div className="flex items-center justify-between mb-3">
          <p className="text-sm text-muted">
            {t('organizer.eventCompensation.planLabel')}{' '}
            <span className="font-medium text-foreground-secondary">{settings.planName}</span>
            {settings.minCompensationAmount !== null && (
              <span className="ml-2 text-muted">
                {t('organizer.eventCompensation.minLabel', {
                  amount: settings.minCompensationAmount,
                })}
              </span>
            )}
            {settings.maxCompensationAmount !== null && (
              <span className="ml-2 text-muted">
                {t('organizer.eventCompensation.capLabel', {
                  amount: settings.maxCompensationAmount,
                })}
              </span>
            )}
          </p>
          <div className="flex items-center gap-3">
            <CsvExportMenu
              t={t}
              locale={locale}
              label={t('organizer.eventCompensation.exportCsv')}
              onExport={exportCsv}
              disabled={!canExport}
              className="text-sm text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-50"
            />
            <button
              type="button"
              onClick={printReport}
              disabled={!canExport}
              className="text-sm text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('organizer.eventCompensation.exportPdf')}
            </button>
            <button
              onClick={() => void loadReport()}
              disabled={loadingReport}
              className="text-sm text-accent hover:underline disabled:opacity-50"
            >
              {loadingReport ? t('common.loading') : t('organizer.eventCompensation.refresh')}
            </button>
          </div>
        </div>
      )}

      {report && (
        <div className="overflow-x-auto border border-border rounded-xl">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-background border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                <th className="py-3 px-4">{t('organizer.eventCompensation.referee')}</th>
                <th className="py-3 px-4 text-center">
                  {t('organizer.eventCompensation.poolPoints')}
                </th>
                <th className="py-3 px-4 text-center">
                  {t('organizer.eventCompensation.swissPoints')}
                </th>
                <th className="py-3 px-4 text-center">
                  {t('organizer.eventCompensation.bracketPoints')}
                </th>
                <th className="py-3 px-4 text-center">
                  {t('organizer.eventCompensation.finalsPoints')}
                </th>
                <th className="py-3 px-4 text-center">{t('organizer.eventCompensation.total')}</th>
                <th className="py-3 px-4 text-center">{t('organizer.eventCompensation.amount')}</th>
                <th className="py-3 px-4 text-center">{t('organizer.eventCompensation.paid')}</th>
              </tr>
            </thead>
            <tbody>
              {report.referees.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-muted">
                    {t('organizer.eventCompensation.empty')}
                  </td>
                </tr>
              )}
              {report.referees.map((referee) => (
                <Fragment key={referee.personId}>
                  <tr
                    className="border-b border-border hover:bg-background cursor-pointer"
                    onClick={() => toggleExpand(referee.personId)}
                  >
                    <td className="py-2.5 px-4 font-medium text-foreground">
                      <span aria-hidden="true" className="mr-1 text-muted text-xs">
                        {expandedRows.has(referee.personId) ? '▾' : '▸'}
                      </span>
                      {referee.displayName}
                    </td>
                    <td className="py-2.5 px-4 text-center text-foreground-secondary tabular-nums">
                      {phaseTokens(referee, 'pool')}
                    </td>
                    <td className="py-2.5 px-4 text-center text-foreground-secondary tabular-nums">
                      {phaseTokens(referee, 'swiss')}
                    </td>
                    <td className="py-2.5 px-4 text-center text-foreground-secondary tabular-nums">
                      {phaseTokens(referee, 'bracket')}
                    </td>
                    <td className="py-2.5 px-4 text-center text-foreground-secondary tabular-nums">
                      {phaseTokens(referee, 'finals')}
                    </td>
                    <td className="py-2.5 px-4 text-center font-semibold text-foreground tabular-nums">
                      {t('organizer.eventCompensation.pointsValue', {
                        value: referee.totalTokens.toFixed(1),
                      })}
                    </td>
                    <td className="py-2.5 px-4 text-center font-semibold text-foreground tabular-nums">
                      {t('organizer.eventCompensation.euroAmount', {
                        amount: referee.amountOwed.toFixed(2),
                      })}
                    </td>
                    <td className="py-2.5 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                      <input
                        aria-label={t('organizer.eventCompensation.paidFor', {
                          referee: referee.displayName,
                        })}
                        type="checkbox"
                        checked={referee.paid}
                        disabled={isReadOnly}
                        onChange={(e) => void togglePaid(referee.personId, e.target.checked)}
                        className="accent-accent w-4 h-4"
                      />
                    </td>
                  </tr>
                  {expandedRows.has(referee.personId) && (
                    <tr
                      key={`${referee.personId}-detail`}
                      className="border-b border-border bg-background"
                    >
                      <td colSpan={8} className="px-8 py-3">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-muted uppercase tracking-wide">
                              <th className="text-left pb-1">
                                {t('organizer.eventCompensation.role')}
                              </th>
                              <th className="text-left pb-1">
                                {t('organizer.eventCompensation.phase')}
                              </th>
                              <th className="text-center pb-1">
                                {t('organizer.eventCompensation.matches')}
                              </th>
                              <th className="text-center pb-1">
                                {t('organizer.eventCompensation.pointsPerMatch')}
                              </th>
                              <th className="text-center pb-1">
                                {t('organizer.eventCompensation.subtotal')}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {referee.breakdown.map((line, i) => {
                              const phaseLabelKey = PHASE_LABEL_KEYS[line.phase];

                              return (
                                <tr key={i} className="text-foreground-secondary">
                                  <td className="py-0.5">
                                    {refereeRoleName(line.role, t, skillNameById)}
                                  </td>
                                  <td className="py-0.5">
                                    {phaseLabelKey ? t(phaseLabelKey) : line.phase}
                                  </td>
                                  <td className="py-0.5 text-center tabular-nums">
                                    {line.matchCount}
                                  </td>
                                  <td className="py-0.5 text-center tabular-nums">
                                    {line.tokensPerMatch}
                                  </td>
                                  <td className="py-0.5 text-center tabular-nums font-medium">
                                    {line.subtotal.toFixed(1)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        {referee.paid && referee.paidAt && (
                          <p className="text-xs text-success mt-2">
                            {t('organizer.eventCompensation.paidOn', {
                              date: new Date(referee.paidAt).toLocaleDateString(
                                localeToBcp47(locale),
                              ),
                            })}
                          </p>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {report.referees.length > 0 && (
                <tr className="bg-background border-t border-border">
                  <td
                    colSpan={5}
                    className="py-3 px-4 text-sm font-bold text-foreground-secondary text-right"
                  >
                    {t('organizer.eventCompensation.totalToPay')}
                  </td>
                  <td className="py-3 px-4 text-center font-bold text-foreground tabular-nums">
                    {t('organizer.eventCompensation.euroAmount', {
                      amount: report.grandTotal.toFixed(2),
                    })}
                  </td>
                  <td aria-label={t('organizer.eventCompensation.paid')} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
