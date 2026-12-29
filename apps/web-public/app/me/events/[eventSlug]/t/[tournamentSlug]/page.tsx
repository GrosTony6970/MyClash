'use client';

/**
 * In-app tournament view for the personal space. Renders the SAME tab content
 * as the public `/e/[eventSlug]/t/[tournamentSlug]` page (Pools · Pool matches ·
 * Standings · Bracket · Final ranking) but inside the `/me` shell, and
 * highlights the logged-in user's own row/slot via `highlightSideId` (their side key for this
 * tournament: their Registration id, or their team id; null when they're referee-only).
 */

import { fetchRenewingLogin } from '@myclash/api-client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { getPublicApiUrl } from '@/lib/api-url';
import { useI18n } from '@myclash/next-i18n/client';
import { sideKey } from '@myclash/types/side-key';
import { refereeRowKey } from '@myclash/ui';
import { useMyEvents } from '@/components/me/hooks';
import { HubLoading, HubNotFound } from '@/components/me/EventHubChrome';
import { ReadFailed } from '@/components/me/ReadFailed';
import {
  bracketPhaseType,
  derivePodium,
  colorTokenToHex,
  type TournamentData,
} from '../../../../../e/[eventSlug]/t/[tournamentSlug]/tournament-data';
import { SwissRoundsView } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/SwissRoundsView';
import { StandingsView } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/StandingsView';
import { PoolMatchesView } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/PoolMatchesView';
import { BracketLive } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/BracketLive';
import {
  TournamentTabs,
  type TabKey,
} from '../../../../../e/[eventSlug]/t/[tournamentSlug]/TournamentTabs';
import { PoolsCompositionView } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/PoolsCompositionView';
import { PoolListSelfFocus } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/PoolListSelfFocus';
import { buildSelfPoolHighlight } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/self-pool-highlight';
import { DEFAULT_EVENT_TIMEZONE } from '@myclash/time';
import { FinalRankingTab } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/FinalRankingTab';

function BackIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2}>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

export default function PersonalTournamentPage() {
  const { eventSlug, tournamentSlug } = useParams<{ eventSlug: string; tournamentSlug: string }>();
  const { t, locale } = useI18n();
  const { events, loading } = useMyEvents();
  const [data, setData] = useState<TournamentData | null>(null);
  // Only a 404 says there is no such Tournament; any other failure offers the read again.
  const [failure, setFailure] = useState<'notFound' | 'unread' | null>(null);
  const [asked, setAsked] = useState(0);

  const myEvent = events?.find((e) => e.event.slug === eventSlug) ?? null;
  const myEntry = myEvent?.tournaments.find((tr) => tr.slug === tournamentSlug) ?? null;
  // Her side here: her Registration, or her team in a team Tournament (ruling 1137). Never both:
  // the database refuses a Registration in a team Tournament and a team in an individual one
  // (`entrant_kind_holds`, `team_slots_team_fkey`, `entrant_kind_is_settled`, 0281), and "my
  // events" fails before it would send both (`sideKey` throws).
  const highlightSideId = sideKey(myEntry?.registrationId, myEntry?.team?.id);

  useEffect(() => {
    const controller = new AbortController();
    void fetchRenewingLogin(
      getPublicApiUrl(),
      `/api/v1/events/${eventSlug}/tournaments/${tournamentSlug}/standings`,
      { credentials: 'include', cache: 'no-store', signal: controller.signal },
    )
      .then(async (res) => {
        if (res.ok) setData((await res.json()) as TournamentData);
        else setFailure(res.status === 404 ? 'notFound' : 'unread');
      })
      .catch((err: unknown) => {
        if (!(err instanceof DOMException && err.name === 'AbortError')) setFailure('unread');
      });
    return () => controller.abort();
  }, [eventSlug, tournamentSlug, asked]);

  if (loading || (!data && !failure)) return <HubLoading />;
  if (failure === 'unread') {
    const readAgain = () => {
      setFailure(null);
      setAsked((n) => n + 1);
    };
    return (
      <main id="main-content" className="mx-auto min-h-screen max-w-2xl px-4 py-6">
        <ReadFailed title={t('publicApp.tournament.errors.loadFailedTitle')} onRetry={readAgain} />
      </main>
    );
  }
  if (failure || !data) return <HubNotFound />;

  const { tournament, pools, bracketSlots, bracketSize, seatedEntrantIds, bracketRounds } = data;
  // Every tab names the entrants by the Tournament's kind, never by guessing from the seats.
  const teams = tournament.entrantKind === 'team';
  // Resolve which pools are "yours" (fight in and/or referee) for the Pool List
  // ring + name highlight + auto-scroll. Empty/null when the viewer has no role
  // in this tournament. The bracket self-focus is driven separately inside
  // BracketLive off highlightSideId.
  const self = buildSelfPoolHighlight({
    refereeOf: myEvent?.refereeOf ?? [],
    tournamentName: tournament.name,
    pools,
    highlightSideId,
  });
  // Bracket referee self-highlight: the viewer's own match-scoped assignments in
  // this tournament, keyed (`refereeRowKey`) to match each MatchCard's
  // referee rows. `bracketSlotId` is null for pool/lice scopes → filtered out.
  const refereeSelfKeys = new Set(
    (myEvent?.refereeOf ?? [])
      .filter((r) => r.tournamentName === tournament.name && r.bracketSlotId)
      .map((r) => refereeRowKey(r.bracketSlotId!, r.role, r.refereeName)),
  );
  const podium = derivePodium(bracketSlots, {
    phaseType: data.phaseType,
    wbRounds: data.wbRounds,
    lbRounds: data.lbRounds,
    secondChanceTarget: data.secondChanceTarget,
    bronzeMatch: data.bronzeMatch,
  });
  const podiumDecided = !!(podium?.gold && podium.silver);
  const tournamentColor = tournament.color ?? null;
  const accentColor = colorTokenToHex(tournamentColor);

  const isDraft = tournament.status === 'draft';
  const poolsTabVisible = pools.length > 0;
  const swissTabVisible = !isDraft && Boolean(data.swissPhaseId);
  const bracketTabVisible = !isDraft;
  const finalRankingTabVisible = !isDraft;

  const visibleByKey: Partial<Record<TabKey, boolean>> = {
    pools: poolsTabVisible,
    poolmatches: poolsTabVisible,
    // Swiss has standings too — gating this on pools alone hid them for a
    // Swiss-only tournament, which is where the /me referee cards deep-link.
    standings: poolsTabVisible || swissTabVisible,
    swiss: swissTabVisible,
    bracket: bracketTabVisible,
    finalranking: finalRankingTabVisible,
  };
  const preferredDefault: TabKey =
    tournament.status === 'completed'
      ? 'finalranking'
      : tournament.status === 'running'
        ? 'standings'
        : 'pools';
  const fallbackOrder: TabKey[] = [
    'pools',
    'poolmatches',
    'standings',
    'swiss',
    'bracket',
    'finalranking',
  ];
  const defaultTab: TabKey = visibleByKey[preferredDefault]
    ? preferredDefault
    : (fallbackOrder.find((k) => visibleByKey[k]) ?? 'pools');

  return (
    <main id="main-content" className="mx-auto min-h-screen max-w-2xl lg:max-w-6xl">
      <div className="sticky top-16 z-sticky border-b border-border bg-surface px-4 py-3">
        <Link
          href={`/me/events/${eventSlug}`}
          className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-foreground"
        >
          <BackIcon />
          {t('publicApp.me.hub.backToOverview')}
        </Link>
        <h1 className="mt-1 font-display text-xl font-bold text-foreground">{tournament.name}</h1>
        <p className="text-xs text-muted">
          {tournament.weapon && `${tournament.weapon} · `}
          {tournament.rulesetCode}
        </p>
      </div>

      <div className="px-4 py-4">
        <TournamentTabs
          defaultTab={defaultTab}
          colorToken={tournamentColor}
          tabs={[
            {
              key: 'pools',
              label: t('publicApp.tournament.tabs.poolList'),
              visible: poolsTabVisible,
              panel: (
                <>
                  <PoolListSelfFocus targetPoolId={self.scrollTargetPoolId} />
                  <PoolsCompositionView
                    pools={pools.map((p) => ({
                      id: p.id,
                      name: p.name,
                      members: p.members ?? [],
                      referees: p.referees ?? [],
                      liceName: p.liceName ?? null,
                      liceColorHex: p.liceColorHex ?? null,
                      startAt: p.startAt ?? null,
                    }))}
                    accentColor={accentColor}
                    colorToken={tournamentColor}
                    highlightSideId={highlightSideId}
                    ringPoolIds={self.ringPoolIds}
                    refereeRowKeys={self.refereeRowKeys}
                    wide
                    teams={teams}
                    locale={locale}
                    timezone={myEvent?.event.timezone ?? DEFAULT_EVENT_TIMEZONE}
                  />
                </>
              ),
            },
            {
              key: 'poolmatches',
              label: t('publicApp.tournament.tabs.poolMatches'),
              visible: poolsTabVisible,
              panel: (
                <PoolMatchesView
                  eventSlug={eventSlug}
                  tournamentSlug={tournamentSlug}
                  colorToken={tournamentColor}
                  teams={teams}
                  highlightSideId={highlightSideId}
                />
              ),
            },
            {
              key: 'standings',
              label: t('publicApp.tournament.tabs.standings'),
              visible: poolsTabVisible || swissTabVisible,
              panel: (
                <StandingsView
                  tournamentId={tournament.id}
                  pools={pools}
                  seatedEntrantIds={seatedEntrantIds}
                  colorToken={tournamentColor}
                  teams={teams}
                  highlightSideId={highlightSideId}
                />
              ),
            },
            {
              key: 'swiss',
              label: t('publicApp.tournament.tabs.swiss'),
              visible: swissTabVisible,
              panel: (
                <SwissRoundsView tournamentId={tournament.id} highlightSideId={highlightSideId} />
              ),
            },
            {
              key: 'bracket',
              label: t('publicApp.tournament.tabs.bracket'),
              visible: bracketTabVisible,
              panel:
                bracketSlots.length > 0 ? (
                  <BracketLive
                    eventSlug={eventSlug}
                    tournamentSlug={tournamentSlug}
                    initialSlots={bracketSlots}
                    bracketSize={bracketSize}
                    mainBracketSize={data.mainBracketSize}
                    byeCount={data.byeCount}
                    byeSeedCount={data.byeSeedCount}
                    playInMatchCount={data.playInMatchCount}
                    hasPlayInRound={data.hasPlayInRound}
                    rounds={bracketRounds}
                    phaseType={bracketPhaseType(data.phaseType)}
                    wbRounds={data.wbRounds}
                    lbRounds={data.lbRounds}
                    weapon={tournament.weapon}
                    tournamentName={tournament.name}
                    podium={podium}
                    podiumDecided={podiumDecided}
                    highlightSideId={highlightSideId}
                    personalView
                    refereeSelfKeys={refereeSelfKeys}
                    sideColors={tournament.sideColors}
                    teams={teams}
                  />
                ) : (
                  <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted">
                    {t('publicApp.tournament.bracket.placeholder')}
                  </div>
                ),
            },
            {
              key: 'finalranking',
              label: t('publicApp.tournament.tabs.finalRanking'),
              visible: finalRankingTabVisible,
              panel: (
                <FinalRankingTab
                  tournamentId={tournament.id}
                  bracketSlots={bracketSlots}
                  highlightSideId={highlightSideId}
                />
              ),
            },
          ]}
        />
      </div>
    </main>
  );
}
