'use client';

/**
 * Swiss phase management.
 * Route: /org/[slug]/events/[eventId]/swiss
 *
 * The sibling of the Pools and Bracket routes, between them in the nav because
 * that is where the phase sits: pools → Swiss → bracket is a valid three-stage
 * tournament (decision 10), and `phases.sort_order` orders them the same way.
 *
 * Four tabs, hash-routed through the SHARED `parseHashTab` the pools shell uses.
 * Note none of the tab keys contains a hyphen — that helper splits on `-` to
 * strip a tab's inner state (`#standings-by-pool`), so a hyphenated key could
 * never match itself.
 */

import { useI18n } from '@myclash/next-i18n/client';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import { TournamentColorDot } from '@myclash/ui';
import { parseHashTab } from '../pools/parse-hash-tab';
import { useEventStatus } from '../_hooks/useEventStatus';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { phaseChoices } from '@/lib/tournaments-using';
import { PhaseNotInFormat } from '@/components/PhaseNotInFormat';
import { ReadFailed } from '@/components/ReadFailed';
import { OverBlockNotice, type OverBlock } from '@/components/OverBlockNotice';
import { useTournamentChoice } from '@/hooks/useTournamentChoice';
import { useSwissAdmin } from './useSwissAdmin';
import { ConfigureTab } from './_tabs/ConfigureTab';
import { RoundsTab } from './_tabs/RoundsTab';
import { StandingsTab } from './_tabs/StandingsTab';
import { RefereesTab } from './_tabs/RefereesTab';

type TabKey = 'configure' | 'rounds' | 'standings' | 'referees';

const TABS: Array<{ key: TabKey; labelKey: string }> = [
  { key: 'configure', labelKey: 'organizer.swiss.tabs.configure' },
  { key: 'rounds', labelKey: 'organizer.swiss.tabs.rounds' },
  { key: 'standings', labelKey: 'organizer.swiss.tabs.standings' },
  { key: 'referees', labelKey: 'organizer.swiss.tabs.referees' },
];

function readHashTab(): TabKey {
  if (typeof window === 'undefined') return 'configure';
  return (
    parseHashTab(
      window.location.hash,
      TABS.map((tab) => tab.key),
    ) ?? 'configure'
  );
}

export default function SwissPage() {
  const { t } = useI18n();

  const { slug, eventId } = useParams<{ slug: string; eventId: string }>();
  const apiUrl = getPublicApiUrl();
  const { isReadOnly } = useEventStatus(eventId);

  const [tournaments, setTournaments] = useState<
    Array<{ id: string; name: string; color?: string | null }>
  >([]);
  const [listError, setListError] = useState<string | null>(null);
  const [listAttempt, setListAttempt] = useState(0);
  // Ruling 67: the picker offers the Tournaments whose format has Swiss; one a link names
  // without it opens too, and the page says so instead of offering its buttons.
  const linked = useSearchParams().get('tournamentId');
  const choices = phaseChoices(tournaments, 'swiss', linked);
  const [selectedTournament, setSelectedTournament] = useTournamentChoice(eventId, choices.ids);
  const outside = choices.outside(selectedTournament);
  const [activeTab, setActiveTab] = useState<TabKey>('configure');
  /** The warning at the last Generate (ruling 76), kept with its Tournament. */
  const [overBlock, setOverBlock] = useState<{ tournamentId: string; over: OverBlock } | null>(
    null,
  );

  const swiss = useSwissAdmin(selectedTournament, t('organizer.swiss.errors.loadFailed'));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs the active tab from the URL hash on mount and on hashchange
    setActiveTab(readHashTab());
    function onHash() {
      setActiveTab(readHashTab());
    }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Array<{ id: string; name: string; format_json?: unknown }>>(
      apiUrl,
      `/api/v1/events/${eventId}/tournaments`,
      { signal: controller.signal },
    ).then((r) => {
      setListError(r.ok ? null : failureMessage(r, t, t('organizer.tournaments.loadError')));
      if (r.ok) setTournaments(r.data);
    });
    return () => controller.abort();
  }, [eventId, apiUrl, t, listAttempt]);

  function selectTab(key: TabKey) {
    // eslint-disable-next-line react-hooks/immutability -- intentional navigation side-effect: the hashchange listener drives the tab state
    window.location.hash = `#${key}`;
  }

  const selected = tournaments.find((tour) => tour.id === selectedTournament) ?? null;
  const hasPhase = swiss.view?.phaseId != null;
  // No phase is known to be missing before its read came.
  const unread = selectedTournament !== '' && !swiss.view;

  return (
    <main className="mx-auto w-full max-w-[110rem] px-6 py-8 lg:px-8">
      <nav
        aria-label={t('organizer.swiss.page.sectionsAria')}
        className="mb-6 flex gap-1 border-b border-border"
      >
        {TABS.map((tab) => {
          // Everything but Configure needs a phase to exist; Referees also
          // needs a tournament picked, because the board is event-wide.
          const disabled =
            (tab.key !== 'configure' && !hasPhase) ||
            (tab.key === 'referees' && !selectedTournament);
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => !disabled && selectTab(tab.key)}
              disabled={disabled}
              title={disabled && !unread ? t('organizer.swiss.tabs.disabledHint') : undefined}
              className={[
                'border-b-2 px-4 py-2 text-sm font-medium transition-colors',
                activeTab === tab.key
                  ? 'border-accent text-accent'
                  : disabled
                    ? 'border-transparent text-muted cursor-not-allowed'
                    : 'border-transparent text-foreground-secondary hover:text-foreground',
              ].join(' ')}
            >
              {t(tab.labelKey)}
            </button>
          );
        })}
      </nav>

      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <div className="mb-1 flex items-center gap-2 text-sm text-muted">
            <OrgCrumb slug={slug} className="hover:text-foreground-secondary" />
            <span>/</span>
            <EventCrumb
              slug={slug}
              eventId={eventId}
              className="hover:text-foreground-secondary"
              fallback={t('organizer.phaseVisibility.breadcrumbEvent')}
            />
            <span>/</span>
            <span className={selected ? 'text-muted' : 'font-medium text-foreground'}>
              {t('organizer.swiss.page.title')}
            </span>
            {selected && (
              <>
                <span>/</span>
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <TournamentColorDot color={selected.color} />
                  {selected.name}
                </span>
              </>
            )}
          </div>
          <h1 className="font-display text-2xl font-bold sm:text-3xl">
            {t('organizer.swiss.page.title')}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            {t('organizer.swiss.page.description')}
          </p>
        </div>
      </div>

      {choices.usable.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {choices.usable.map((tour) => {
            const active = selectedTournament === tour.id;
            return (
              <button
                key={tour.id}
                type="button"
                onClick={() => setSelectedTournament(tour.id)}
                className={[
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                  active
                    ? 'border-accent bg-accent text-accent-foreground'
                    : 'border-border bg-surface text-foreground-secondary hover:border-border',
                ].join(' ')}
              >
                <TournamentColorDot color={tour.color} />
                {tour.name}
              </button>
            );
          })}
        </div>
      )}

      {swiss.error && unread && (
        <ReadFailed message={swiss.error} onRetry={() => void swiss.reload()} />
      )}
      {swiss.error && !unread && (
        <div className="mb-4 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {swiss.error}
        </div>
      )}

      {listError && !selectedTournament && (
        <ReadFailed message={listError} onRetry={() => setListAttempt((n) => n + 1)} />
      )}
      {!selectedTournament && !listError && (
        <p className="text-sm text-muted">{t('organizer.swiss.page.pickTournament')}</p>
      )}

      {outside && (
        <PhaseNotInFormat
          phase="swiss"
          tournamentId={selectedTournament}
          damaged={choices.damaged(selectedTournament)}
        />
      )}

      {overBlock?.tournamentId === selectedTournament && (
        <OverBlockNotice overBlock={overBlock.over} />
      )}

      {selectedTournament && activeTab === 'configure' && !outside && !(unread && swiss.error) && (
        <ConfigureTab
          tournamentId={selectedTournament}
          swiss={swiss}
          isReadOnly={isReadOnly}
          slug={slug}
          eventId={eventId}
          onOverBlock={(over) => setOverBlock({ tournamentId: selectedTournament, over })}
        />
      )}
      {selectedTournament && activeTab === 'rounds' && hasPhase && (
        <RoundsTab swiss={swiss} isReadOnly={isReadOnly} slug={slug} eventId={eventId} />
      )}
      {selectedTournament && activeTab === 'standings' && hasPhase && (
        <StandingsTab key={selectedTournament} tournamentId={selectedTournament} />
      )}
      {selectedTournament && activeTab === 'referees' && hasPhase && (
        <RefereesTab
          eventId={eventId}
          tournamentId={selectedTournament}
          swiss={swiss}
          isReadOnly={isReadOnly}
        />
      )}
    </main>
  );
}
