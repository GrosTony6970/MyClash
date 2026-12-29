'use client';

import { useEffect, useState } from 'react';
import { localeToBcp47 } from '@myclash/time';
import { Button } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage, isApiForbidden } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';

interface RecapContent {
  content: string;
  status: 'draft' | 'published';
  generatedAt: string;
  /** Set while a recap is on the public page, even when a newer draft waits (ruling 889). */
  publishedAt: string | null;
  model: string | null;
}

const LOCALES = ['en', 'fr'] as const;
type Locale = (typeof LOCALES)[number];

/**
 * Organizer control for the AI tournament recap: generate → review → publish. `closedWhy` closes
 * its three saves for a reader the server refuses them (below admin, ruling 103); an archived
 * Event does not close them (ruling 379).
 */
export function RecapTab({
  tournamentId,
  closedWhy,
}: {
  tournamentId: string;
  closedWhy: string | undefined;
}) {
  const { locale: uiLocale, t } = useI18n();
  const apiUrl = getPublicApiUrl();
  // A PATH, not a URL: the seam takes the base separately.
  const base = `/api/v1/generated-content/tournament_recap/${tournamentId}`;

  const [locale, setLocale] = useState<Locale>('en');
  const [content, setContent] = useState<RecapContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The recap was not read: one may exist, on the public page even, so Generate waits.
  const [readError, setReadError] = useState<string | null>(null);
  // Read by admins alone: the tab says so to anybody else, and offers no Retry.
  const [adminsOnly, setAdminsOnly] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void apiRequest<RecapContent | null>(apiUrl, `${base}?locale=${locale}`)
      .then((r) => {
        if (cancelled) return;
        setContent(r.ok ? r.data : null);
        const refused = !r.ok && isApiForbidden(r);
        setAdminsOnly(refused);
        setReadError(
          r.ok || refused ? null : failureMessage(r, t, t('organizer.recap.loadFailed')),
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiUrl, base, locale, attempt, t]);

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<RecapContent>(apiUrl, `${base}/generate?locale=${locale}`, {
        method: 'POST',
      });
      if (!r.ok) {
        // A refused generation says whether it was the budget, the key or the
        // provider — this is the one on this tab that costs money.
        const message = failureMessage(r, t, t('organizer.recap.error'));
        if (message) setError(message);
        return;
      }
      setContent(r.data);
    } finally {
      setBusy(false);
    }
  }

  async function setPublished(publish: boolean) {
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<RecapContent>(
        apiUrl,
        `${base}/${publish ? 'publish' : 'unpublish'}?locale=${locale}`,
        { method: 'POST' },
      );
      if (!r.ok) {
        const message = failureMessage(r, t, t('organizer.recap.error'));
        if (message) setError(message);
        return;
      }
      setContent(r.data);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-lg font-semibold text-foreground">
          {t('organizer.recap.title')}
        </h2>
        <p className="mt-1 text-sm text-foreground-secondary">{t('organizer.recap.subtitle')}</p>
      </div>

      <div className="flex items-center gap-2">
        <span className="text-sm text-foreground-secondary">{t('organizer.recap.language')}</span>
        {LOCALES.map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => {
              setLoading(true);
              setLocale(l);
            }}
            className={[
              'rounded-md border px-3 py-1 text-sm',
              locale === l
                ? 'border-accent bg-accent/10 text-foreground'
                : 'border-border text-foreground-secondary hover:border-muted',
            ].join(' ')}
          >
            {l.toUpperCase()}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      {loading ? (
        <p className="text-sm text-muted">{t('common.loading')}</p>
      ) : content ? (
        <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
          <div className="flex items-center justify-between">
            <span
              className={[
                'rounded-full px-2 py-0.5 text-xs font-medium',
                content.status === 'published'
                  ? 'bg-success/10 text-success'
                  : 'bg-background text-muted',
              ].join(' ')}
            >
              {content.status === 'published'
                ? t('organizer.recap.published')
                : t('organizer.recap.draft')}
            </span>
            <span className="text-xs text-muted">
              {t('organizer.recap.generatedOn', {
                date: new Date(content.generatedAt).toLocaleDateString(localeToBcp47(uiLocale)),
              })}
            </span>
          </div>
          {content.status === 'draft' && content.publishedAt && (
            <p className="text-sm text-foreground-secondary">{t('organizer.recap.liveNote')}</p>
          )}
          <p className="whitespace-pre-wrap text-sm text-foreground">{content.content}</p>
        </div>
      ) : readError ? (
        <ReadFailed message={readError} onRetry={() => setAttempt((n) => n + 1)} />
      ) : (
        <p className="text-sm text-muted">
          {adminsOnly && closedWhy ? closedWhy : t('organizer.recap.empty')}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          disabled={busy || loading || !!readError || !!closedWhy}
          title={closedWhy}
          onClick={() => void generate()}
        >
          {content ? t('organizer.recap.regenerate') : t('organizer.recap.generate')}
        </Button>
        {content && content.status !== 'published' && (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy || !!closedWhy}
            title={closedWhy}
            onClick={() => void setPublished(true)}
          >
            {t('organizer.recap.publish')}
          </Button>
        )}
        {content?.publishedAt && (
          <Button
            variant="cancel"
            size="sm"
            disabled={busy || !!closedWhy}
            title={closedWhy}
            onClick={() => void setPublished(false)}
          >
            {t('organizer.recap.unpublish')}
          </Button>
        )}
      </div>
    </div>
  );
}
