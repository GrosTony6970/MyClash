'use client';

import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, type ApiResult } from '@myclash/api-client';
import { ReadFailed } from '@/components/ReadFailed';
import { queryFailureMessage } from '@/lib/tournament-query-refusal';

interface Tournament {
  id: string;
  name: string;
}

interface ToolResult {
  render_hint: 'table' | 'list' | 'card' | 'comparison' | 'summary_stats' | 'empty';
  title: string;
  columns?: string[];
  rows?: Array<Record<string, string | number>>;
  items?: Array<{ label: string; value: string | number }>;
  card?: Record<string, string | number>;
  comparison?: { entities: string[]; metrics: Record<string, Array<string | number>> };
  metadata: {
    tool_name: string;
    arguments: Record<string, unknown>;
    notes?: string[];
  };
}

interface QueryResponse {
  kind: 'result' | 'clarification' | 'refusal';
  language: 'en' | 'fr';
  toolCalled?: string;
  result?: ToolResult;
  summary?: string;
  message?: string;
  costEur: number;
  totalSpendEur: number;
}

interface Estimate {
  estimatedCostEur: number;
  currentSpend: number;
  cap: number | null;
  allowed: boolean;
}

interface QueryHistoryItem {
  question: string;
  summary: string | null;
  cost_eur: number;
  created_at: string;
}

interface Settings {
  accessPolicy: string;
  rateLimitPerHour: number;
}

const SUGGESTION_KEYS = [
  'topWinRateEn',
  'topWinRateFr',
  'licesBehindEn',
  'licesBehindFr',
  'poolRemainingEn',
  'poolRemainingFr',
  'onScheduleEn',
  'onScheduleFr',
  'laggingRefsEn',
  'laggingRefsFr',
] as const;

export function TournamentQueryPanel(props: {
  apiUrl: string;
  tournaments: Tournament[];
  /** The Event is archived: the server refuses a question, its estimate and the settings. */
  readOnly: boolean;
}) {
  const { apiUrl, tournaments, readOnly } = props;
  const { t, locale } = useI18n();
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [question, setQuestion] = useState('');
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [response, setResponse] = useState<QueryResponse | null>(null);
  // Null until read, both: the rule of access shown is the saved one, never a default.
  const [history, setHistory] = useState<QueryHistoryItem[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metadataOpen, setMetadataOpen] = useState(false);
  const activeTournamentId = selectedTournamentId || tournaments[0]?.id || '';

  useEffect(() => {
    if (!activeTournamentId || question.trim().length < 4) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      // Silent, as before: the cost estimate is a hint beside the Ask button
      // that fires on every keystroke, and the ask itself reports the refusal.
      void apiRequest<Estimate>(
        apiUrl,
        `/api/v1/tournaments/${activeTournamentId}/query/estimate`,
        { method: 'POST', signal: controller.signal, body: { question, locale } },
      ).then((r) => {
        if (r.ok) setEstimate(r.data);
      });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [apiUrl, activeTournamentId, question, locale]);

  useEffect(() => {
    if (!activeTournamentId) return;
    const controller = new AbortController();
    void Promise.all([
      apiRequest<{ queries: QueryHistoryItem[] }>(
        apiUrl,
        `/api/v1/tournaments/${activeTournamentId}/query/history`,
        { signal: controller.signal },
      ),
      apiRequest<Settings>(apiUrl, `/api/v1/tournaments/${activeTournamentId}/query/settings`, {
        signal: controller.signal,
      }),
    ]).then(([historyRes, settingsRes]) => {
      if (historyRes.ok) setHistory(historyRes.data.queries.slice(0, 5));
      // A Retry of the history leaves an unsaved change of the rule as it is.
      if (settingsRes.ok) setSettings((shown) => shown ?? settingsRes.data);
      const lost = (r: ApiResult<unknown>, key: string) =>
        r.ok ? null : queryFailureMessage(r, t, t(key));
      setHistoryError(lost(historyRes, 'organizer.tournamentQuery.historyLoadError'));
      setSettingsError(lost(settingsRes, 'organizer.tournamentQuery.settingsLoadError'));
    });
    return () => controller.abort();
  }, [apiUrl, activeTournamentId, t, attempt]);
  const readAgain = () => setAttempt((n) => n + 1);

  /** Another Tournament: what was read of the last one never stands in for it. */
  function pickTournament(tournamentId: string) {
    setSelectedTournamentId(tournamentId);
    setHistory(null);
    setHistoryError(null);
    setSettings(null);
    setSettingsError(null);
  }

  const suggestions = useMemo(
    () => SUGGESTION_KEYS.map((key) => t(`organizer.tournamentQuery.suggestions.${key}`)),
    [t],
  );

  async function askQuestion(nextQuestion = question) {
    if (!activeTournamentId || nextQuestion.trim().length < 4) return;
    setBusy(true);
    setError(null);
    setResponse(null);
    try {
      const r = await apiRequest<QueryResponse>(
        apiUrl,
        `/api/v1/tournaments/${activeTournamentId}/query`,
        { method: 'POST', body: { question: nextQuestion, locale } },
      );
      if (!r.ok) {
        // A refused query says whether it was the budget, the key or the
        // question itself. Worth reading — this is the one that costs money.
        const message = queryFailureMessage(r, t, t('organizer.tournamentQuery.queryError'));
        if (message) setError(message);
        return;
      }
      setResponse(r.data);
      await refreshHistory();
    } finally {
      setBusy(false);
    }
  }

  async function refreshHistory() {
    const r = await apiRequest<{ queries: QueryHistoryItem[] }>(
      apiUrl,
      `/api/v1/tournaments/${activeTournamentId}/query/history`,
    );
    if (!r.ok) return;
    setHistory(r.data.queries.slice(0, 5));
    setHistoryError(null);
  }

  async function saveSettings() {
    if (!activeTournamentId || !settings) return;
    setBusy(true);
    try {
      const r = await apiRequest<Settings>(
        apiUrl,
        `/api/v1/tournaments/${activeTournamentId}/query/settings`,
        { method: 'PATCH', body: settings },
      );
      if (!r.ok) {
        // A refused save used to snap the controls back with no word at all.
        const message = queryFailureMessage(r, t, t('organizer.tournamentQuery.queryError'));
        if (message) setError(message);
        return;
      }
      setSettings(r.data);
    } finally {
      setBusy(false);
    }
  }

  if (tournaments.length === 0) return null;

  return (
    <section className="mb-8 rounded-xl border border-border bg-surface p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
            {t('organizer.tournamentQuery.title')}
          </h2>
          <p className="mt-1 text-sm text-foreground-secondary">
            {t('organizer.tournamentQuery.description')}
          </p>
        </div>
        <label className="text-sm font-medium text-foreground-secondary" htmlFor="queryTournament">
          {t('organizer.tournamentQuery.tournament')}
          <select
            id="queryTournament"
            value={activeTournamentId}
            onChange={(event) => pickTournament(event.target.value)}
            className="ml-2 rounded-lg border border-border px-3 py-2"
          >
            {tournaments.map((tournament) => (
              <option key={tournament.id} value={tournament.id}>
                {tournament.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void askQuestion();
        }}
      >
        <label className="flex-1" htmlFor="tournamentQueryQuestion">
          <span className="sr-only">{t('organizer.tournamentQuery.question')}</span>
          <input
            id="tournamentQueryQuestion"
            aria-label={t('organizer.tournamentQuery.question')}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            disabled={readOnly}
            placeholder={t('organizer.tournamentQuery.placeholder')}
            className="w-full rounded-lg border border-border px-3 py-2 text-sm"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !estimate?.allowed || question.trim().length < 4}
          title={readOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
        >
          {busy ? t('organizer.tournamentQuery.asking') : t('organizer.tournamentQuery.ask')}
        </button>
      </form>

      <p className="mt-2 text-xs text-muted">
        {estimate
          ? t('organizer.tournamentQuery.estimate', {
              cost: estimate.estimatedCostEur.toFixed(3),
              spent: estimate.currentSpend.toFixed(2),
              cap: estimate.cap?.toFixed(2) ?? t('common.none'),
            })
          : t('organizer.tournamentQuery.estimatePending')}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {suggestions.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            onClick={() => setQuestion(suggestion)}
            disabled={readOnly}
            className="rounded-full border border-border px-3 py-1 text-xs text-foreground-secondary hover:border-accent"
          >
            {suggestion}
          </button>
        ))}
      </div>

      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      {response && (
        <div className="mt-5 rounded-lg border border-border bg-background p-4">
          {response.kind === 'result' && response.result ? (
            <>
              {response.summary && (
                <p className="mb-3 text-sm text-foreground">{response.summary}</p>
              )}
              <ResultView
                result={response.result}
                metricLabel={t('organizer.tournamentQuery.metric')}
              />
              <ResultNotes result={response.result} />
              <button
                type="button"
                onClick={() => setMetadataOpen(!metadataOpen)}
                className="mt-3 text-xs font-medium text-muted hover:text-foreground"
              >
                {t('organizer.tournamentQuery.metadata')}
              </button>
              {metadataOpen && (
                <pre className="mt-2 overflow-auto rounded bg-surface p-3 text-xs text-foreground-secondary">
                  {JSON.stringify(response.result.metadata, null, 2)}
                </pre>
              )}
            </>
          ) : (
            <p className="text-sm text-foreground-secondary">{response.message}</p>
          )}
        </div>
      )}

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            {t('organizer.tournamentQuery.history')}
          </h3>
          <div className="mt-2 space-y-2">
            {historyError && <ReadFailed message={historyError} onRetry={readAgain} />}
            {history?.length === 0 && !historyError && (
              <p className="text-sm text-muted">{t('organizer.tournamentQuery.emptyHistory')}</p>
            )}
            {history?.map((item) => (
              <button
                key={`${item.created_at}-${item.question}`}
                type="button"
                onClick={() => {
                  setQuestion(item.question);
                  void askQuestion(item.question);
                }}
                disabled={readOnly}
                className="block w-full rounded border border-border bg-surface p-2 text-left text-xs hover:border-accent"
              >
                <span className="font-medium text-foreground">{item.question}</span>
                {item.summary && <span className="mt-1 block text-muted">{item.summary}</span>}
              </button>
            ))}
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-foreground">
            {t('organizer.tournamentQuery.settings')}
          </h3>
          {settingsError && (
            <div className="mt-2">
              <ReadFailed message={settingsError} onRetry={readAgain} />
            </div>
          )}
          {settings && (
            <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_120px_auto]">
              <label className="text-xs text-foreground-secondary" htmlFor="queryAccessPolicy">
                {t('organizer.tournamentQuery.accessPolicy')}
                <select
                  id="queryAccessPolicy"
                  value={settings.accessPolicy}
                  onChange={(event) =>
                    setSettings({ ...settings, accessPolicy: event.target.value })
                  }
                  className="mt-1 w-full rounded border border-border px-2 py-1 text-sm"
                >
                  <option value="organizers_only">
                    {t('organizer.tournamentQuery.access.organizersOnly')}
                  </option>
                  <option value="organizers_head_judges">
                    {t('organizer.tournamentQuery.access.headJudges')}
                  </option>
                  <option value="anyone_with_tournament_access">
                    {t('organizer.tournamentQuery.access.anyone')}
                  </option>
                </select>
              </label>
              <label className="text-xs text-foreground-secondary" htmlFor="queryRateLimit">
                {t('organizer.tournamentQuery.rateLimit')}
                <input
                  id="queryRateLimit"
                  aria-label={t('organizer.tournamentQuery.rateLimit')}
                  type="number"
                  min="1"
                  max="500"
                  value={settings.rateLimitPerHour}
                  onChange={(event) =>
                    setSettings({ ...settings, rateLimitPerHour: Number(event.target.value) })
                  }
                  className="mt-1 w-full rounded border border-border px-2 py-1 text-sm"
                />
              </label>
              <button
                type="button"
                onClick={() => void saveSettings()}
                disabled={busy || readOnly}
                className="self-end rounded border border-border px-3 py-1 text-sm font-medium hover:bg-background disabled:opacity-50"
              >
                {t('actions.save')}
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * The notes of an answer, under it: a list that is cut, a ranking's least number of matches. The first
 * note of an empty answer is the answer (`ResultView`). Keyed by place: an answer never reorders its
 * notes, and two that read the same are two.
 */
function ResultNotes({ result }: { result: ToolResult }) {
  const notes = result.metadata.notes ?? [];
  return (result.render_hint === 'empty' ? notes.slice(1) : notes).map((note, index) => (
    <p key={index} className="mt-2 text-sm text-foreground-secondary">
      {note}
    </p>
  ));
}

function ResultView({ result, metricLabel }: { result: ToolResult; metricLabel: string }) {
  if (result.render_hint === 'empty') {
    return (
      <p className="text-sm text-foreground-secondary">
        {result.metadata.notes?.[0] ?? result.title}
      </p>
    );
  }
  if (result.render_hint === 'card' && result.card) {
    return (
      <div>
        <h3 className="font-semibold text-foreground">{result.title}</h3>
        <dl className="mt-2 grid gap-2 sm:grid-cols-2">
          {Object.entries(result.card).map(([label, value]) => (
            <div key={label} className="rounded bg-surface p-2">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-sm font-semibold text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  if (result.render_hint === 'list' && result.items) {
    return (
      <div>
        <h3 className="font-semibold text-foreground">{result.title}</h3>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
          {result.items.map((item) => (
            <li key={`${item.label}-${item.value}`}>
              <span className="font-medium">{item.label}</span> {item.value}
            </li>
          ))}
        </ol>
      </div>
    );
  }
  if (result.render_hint === 'comparison' && result.comparison) {
    return (
      <div>
        <h3 className="font-semibold text-foreground">{result.title}</h3>
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr>
              <th className="px-2 py-1 text-left" scope="col">
                {metricLabel}
              </th>
              {result.comparison.entities.map((entity) => (
                <th key={entity} className="px-2 py-1 text-left" scope="col">
                  {entity}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Object.entries(result.comparison.metrics).map(([metric, values]) => (
              <tr key={metric}>
                <th className="px-2 py-1 text-left" scope="row">
                  {metric}
                </th>
                {values.map((value, index) => (
                  <td key={`${metric}-${index}`} className="px-2 py-1">
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (result.render_hint === 'summary_stats' && result.items) {
    return (
      <div>
        <h3 className="font-semibold text-foreground">{result.title}</h3>
        <div className="mt-2 grid gap-2 sm:grid-cols-4">
          {result.items.map((item) => (
            <div key={item.label} className="rounded bg-surface p-3">
              <p className="text-xs text-muted">{item.label}</p>
              <p className="text-lg font-bold text-foreground">{item.value}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div>
      <h3 className="font-semibold text-foreground">{result.title}</h3>
      <div className="mt-2 overflow-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              {(result.columns ?? []).map((column) => (
                <th key={column} className="px-2 py-1 text-left" scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(result.rows ?? []).map((row, index) => (
              <tr key={index} className="border-t border-border">
                {(result.columns ?? []).map((column) => (
                  <td key={column} className="px-2 py-1">
                    {row[column]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
