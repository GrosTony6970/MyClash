'use client';

import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import { Modal } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { HistoryLine, type HistoryMatch } from './HistoryLine';
import { Meetings } from './Meetings';

interface Props {
  slug: string;
  apiUrl: string;
  onClose: () => void;
}

const PAGE_SIZE = 20;

/**
 * A fighter's full history, and in the same window her meetings with one opponent. The list stays
 * drawn, hidden, under the meetings: Back shows it with the pages already loaded.
 */
export function MatchHistoryModal({ slug, apiUrl, onClose }: Props) {
  const { t } = useI18n();
  const history = useHistoryPages(slug, apiUrl);
  const [opponentSlug, setOpponentSlug] = useState<string | null>(null);
  /** The "Meetings" button that was pressed: Back gives it the focus again. */
  const pressed = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (opponentSlug === null) pressed.current?.focus();
  }, [opponentSlug]);

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('publicApp.fighterProfile.matchHistoryTitle')}
      footer={
        <button
          onClick={onClose}
          className="rounded p-1 text-muted transition-colors hover:text-foreground"
          aria-label={t('actions.close')}
        >
          ✕
        </button>
      }
    >
      {opponentSlug !== null && (
        <Meetings
          slug={slug}
          opponentSlug={opponentSlug}
          apiUrl={apiUrl}
          onBack={() => setOpponentSlug(null)}
        />
      )}
      <div hidden={opponentSlug !== null}>
        <HistoryList
          history={history}
          slug={slug}
          onMeetings={(opponent, button) => {
            pressed.current = button;
            setOpponentSlug(opponent);
          }}
        />
      </div>
    </Modal>
  );
}

type HistoryPages = ReturnType<typeof useHistoryPages>;

function HistoryList({
  history,
  slug,
  onMeetings,
}: {
  history: HistoryPages;
  slug: string;
  onMeetings: (opponentSlug: string, pressed: HTMLButtonElement) => void;
}) {
  const { t } = useI18n();
  const { items, loading, failed } = history;
  if (items.length === 0) {
    return (
      <p className="p-6 text-center text-sm text-muted">
        {loading
          ? t('common.loading')
          : failed
            ? t('publicApp.fighterProfile.matchHistoryFailed')
            : t('publicApp.fighterProfile.matchHistoryEmpty')}
      </p>
    );
  }
  return (
    <>
      <div className="flex flex-col gap-2 p-4">
        {items.map((match) => (
          <HistoryLine key={match.id} match={match} slug={slug} onMeetings={onMeetings} />
        ))}
      </div>
      <MorePages history={history} />
    </>
  );
}

/** Under the list: the next page, or that there is none. */
function MorePages({ history }: { history: HistoryPages }) {
  const { t } = useI18n();
  const { items, total, failed } = history;
  return (
    <div className="px-4 pb-4 text-center">
      {items.length < total ? (
        <>
          {failed && (
            <p role="alert" className="mb-2 text-xs text-danger">
              {t('publicApp.fighterProfile.matchHistoryFailed')}
            </p>
          )}
          <button
            onClick={() => void history.loadMore()}
            disabled={history.loadingMore}
            className="rounded-lg border border-border bg-surface px-4 py-2 text-sm text-foreground-secondary transition-colors hover:border-muted hover:text-foreground disabled:opacity-50"
          >
            {history.loadingMore
              ? t('common.loading')
              : t('publicApp.fighterProfile.matchHistoryLoadMore')}
          </button>
        </>
      ) : (
        <p className="text-xs text-muted">{t('publicApp.fighterProfile.matchHistoryNoMore')}</p>
      )}
    </div>
  );
}

/**
 * The history, page after page: the first one when the window opens, the next on "Load more". A page
 * that failed is said, never shown as "no matches". The next press of "Load more" asks for it again; a
 * first page that failed is read again when the window is opened again.
 */
function useHistoryPages(slug: string, apiUrl: string) {
  const [items, setItems] = useState<HistoryMatch[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);

  // `loading` starts true, so nothing is set in the effect body itself (set-state-in-effect).
  useEffect(() => {
    const controller = new AbortController();
    void readPage(slug, apiUrl, 0, controller.signal).then((page) => {
      if (controller.signal.aborted) return;
      setTotal(page?.total ?? 0);
      setItems(page?.items ?? []);
      setFailed(!page);
      setLoading(false);
    });
    return () => controller.abort();
  }, [slug, apiUrl]);

  const loadMore = async () => {
    setLoadingMore(true);
    // Taken away first, so a screen reader hears a second failure too.
    setFailed(false);
    // Every page before this one is full, so what is shown says where the next one starts.
    const page = await readPage(slug, apiUrl, items.length);
    if (page) {
      setTotal(page.total);
      setItems((shown) => [...shown, ...page.items]);
    }
    setFailed(!page);
    setLoadingMore(false);
  };

  return { items, total, loading, loadingMore, failed, loadMore };
}

type Page = { items: HistoryMatch[]; total: number };

/** One page of the history; null when it could not be read. */
async function readPage(
  slug: string,
  apiUrl: string,
  offset: number,
  signal?: AbortSignal,
): Promise<Page | null> {
  const path = `/api/v1/fighters/${slug}/matches?limit=${PAGE_SIZE}&offset=${offset}`;
  const result = await apiRequest<Page>(apiUrl, path, { cache: 'no-store', signal });
  return result.ok ? result.data : null;
}
