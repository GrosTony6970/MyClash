'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { failureMessage, fetchRenewingLogin, responseFailure } from '@myclash/api-client';
import { Button, Card } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { ReadFailed } from '@/components/me/ReadFailed';

interface Insight {
  content: string;
  status: 'draft' | 'published';
  generatedAt: string;
  /** Set while an insight is on the public profile, even when a newer draft waits (ruling 889). */
  publishedAt: string | null;
}

/**
 * The fighter's own AI performance insight (BYOK). Runs on their own key via
 * /me/insight (identity resolved server-side). Generate → review → publish to
 * the public profile. Shows a "configure your key" CTA when none is set.
 */
export function InsightCard({ apiUrl }: { apiUrl: string }) {
  const { t, locale } = useI18n();
  const [insight, setInsight] = useState<Insight | null>(null);
  const [read, setRead] = useState<'loading' | 'read' | 'failed'>('loading');
  const [asked, setAsked] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsKey, setNeedsKey] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchRenewingLogin(apiUrl, `/api/v1/me/insight?locale=${locale}`, {
      credentials: 'include',
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        // No insight yet comes as an empty body.
        const body = await r.text();
        setInsight(body ? (JSON.parse(body) as Insight | null) : null);
        setRead('read');
      })
      .catch(() => {
        if (!controller.signal.aborted) setRead('failed');
      });
    return () => controller.abort();
  }, [apiUrl, locale, asked]);

  async function generate() {
    setBusy(true);
    setError(null);
    setNeedsKey(false);
    try {
      const res = await fetchRenewingLogin(apiUrl, `/api/v1/me/insight/generate?locale=${locale}`, {
        method: 'POST',
        credentials: 'include',
      });
      if (res.status === 404) {
        setNeedsKey(true);
        return;
      }
      if (!res.ok) {
        // A refusal the API names by its code is said in the reader's language: a key budget that
        // this call would go over says so (rulings 1172, 1173). A fault keeps the card's sentence.
        const refusal = responseFailure(res.status, await res.json().catch(() => undefined));
        const message = failureMessage(refusal, t, t('publicApp.meInsight.error'));
        if (message) setError(message);
        return;
      }
      setInsight((await res.json()) as Insight);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('publicApp.meInsight.error'));
    } finally {
      setBusy(false);
    }
  }

  async function setPublished(publish: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetchRenewingLogin(
        apiUrl,
        `/api/v1/me/insight/${publish ? 'publish' : 'unpublish'}?locale=${locale}`,
        { method: 'POST', credentials: 'include' },
      );
      if (!res.ok) throw new Error(t('publicApp.meInsight.error'));
      setInsight((await res.json()) as Insight);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('publicApp.meInsight.error'));
    } finally {
      setBusy(false);
    }
  }

  // Not read: "Generate" would say that there is none, and write a new one over it.
  if (read === 'failed') {
    return (
      <Card>
        <h2 className="mb-3 font-display text-lg font-semibold text-foreground">
          {t('publicApp.meInsight.title')}
        </h2>
        <ReadFailed
          title={t('publicApp.meInsight.loadError')}
          onRetry={() => {
            setRead('loading');
            setAsked((n) => n + 1);
          }}
        />
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold text-foreground">
          {t('publicApp.meInsight.title')}
        </h2>
        {insight && (
          <span
            className={[
              'rounded-full px-2 py-0.5 text-xs font-medium',
              insight.status === 'published'
                ? 'bg-accent/10 text-accent'
                : 'bg-background text-muted',
            ].join(' ')}
          >
            {insight.status === 'published'
              ? t('publicApp.meInsight.published')
              : t('publicApp.meInsight.draft')}
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-muted">{t('publicApp.meInsight.subtitle')}</p>

      {needsKey && (
        <p className="mt-3 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground">
          {t('publicApp.meInsight.needsKey')}{' '}
          <Link href="/me/settings" className="font-semibold text-accent underline">
            {t('publicApp.meInsight.configureKey')}
          </Link>
        </p>
      )}
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}

      {read === 'read' && insight?.status === 'draft' && insight.publishedAt && (
        <p className="mt-3 text-sm text-muted">{t('publicApp.meInsight.liveNote')}</p>
      )}
      {read === 'read' && insight && (
        <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
          {insight.content}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          disabled={busy || read !== 'read'}
          onClick={() => void generate()}
        >
          {insight ? t('publicApp.meInsight.regenerate') : t('publicApp.meInsight.generate')}
        </Button>
        {insight && insight.status !== 'published' && (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void setPublished(true)}
          >
            {t('publicApp.meInsight.publish')}
          </Button>
        )}
        {insight?.publishedAt && (
          <Button
            variant="cancel"
            size="sm"
            disabled={busy}
            onClick={() => void setPublished(false)}
          >
            {t('publicApp.meInsight.unpublish')}
          </Button>
        )}
      </div>
    </Card>
  );
}
