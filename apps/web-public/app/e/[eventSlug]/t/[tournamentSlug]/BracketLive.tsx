'use client';

/**
 * BracketLive — public-side live bracket using the admin's @myclash/ui
 * BracketView. Renders read-only: no onOverrideSlot, no onForfeitClick.
 * Clicking a card navigates to /e/<slug>/match/<matchId>.
 *
 * Subscribes to Supabase Realtime on the `matches` table filtered by
 * bracket_slot_id IN slotIds; any change re-fetches the enriched
 * bracket payload so scores + status update without a page reload.
 */

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { scrollTo } from '@/lib/scroll-to';
import { useRouter } from 'next/navigation';
import {
  BracketView,
  MedalPodium,
  isOwnSide,
  type BracketSlotData,
  type ColorToken,
  type PodiumData,
} from '@myclash/ui';
import { extractBronzeMatch, isLiveStatus } from '@myclash/types';
import { useKeptAt } from '@/components/KeptPageBanner';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { getPublicApiUrl } from '@/lib/api-url';
import { useI18n } from '@myclash/next-i18n/client';
import { refereeRoleLabel } from '@/components/me/referee-role';
import { bracketArmed } from './bracket-armed';
import { podiumLabels } from './podium-labels';
import type { BracketSlot } from './tournament-data';

/** A bout in play, as it was before it started. */
function withNoLiveScore(slot: BracketSlot): BracketSlot {
  if (!isLiveStatus(slot.status)) return slot;
  return {
    ...slot,
    status: 'scheduled',
    redScore: 0,
    blueScore: 0,
    redRoundWins: 0,
    blueRoundWins: 0,
  };
}

interface Props {
  eventSlug: string;
  tournamentSlug: string;
  initialSlots: BracketSlot[];
  bracketSize: number;
  mainBracketSize?: number;
  byeCount?: number;
  byeSeedCount?: number;
  playInMatchCount?: number;
  hasPlayInRound?: boolean;
  rounds: number;
  /** Bracket format. Double-elim renders as WB / LB / Grand Final lanes; the
   *  bronze split below applies to single-elim only. */
  phaseType?: 'single_elim' | 'double_elim';
  wbRounds?: number | null;
  lbRounds?: number | null;
  weapon: string | null;
  /** The bout codes' first letters when the Tournament has no weapon. */
  tournamentName: string;
  /** Derived podium (gold/silver/bronze/fourth). Page-level
   *  derivePodium() owns the computation; we only render. */
  podium?: PodiumData;
  /** True when at least gold + silver are decided. Matches the
   *  same gate the Podium tab uses so an in-progress bracket
   *  doesn't render "results pending" tiles above the cards. */
  podiumDecided?: boolean;
  /** Personal space: mark the viewer's own slots with a "YOU" chip. */
  highlightSideId?: string | null;
  /** Personal space (`/me`): default the referee band to OPEN. The public `/e`
   *  page omits it → band defaults folded. */
  personalView?: boolean;
  /** Personal space: `${slotId}::${role ?? ''}` keys flagging the viewer's own
   *  referee rows (accent name + "YOU" chip). */
  refereeSelfKeys?: ReadonlySet<string>;
  /** The tournament's configured fighter-side colour tokens. Without this the
   *  bracket silently fell back to BracketView's old red/blue defaults. */
  sideColors?: { red: string; blue: string } | null;
  /** Whether the Tournament's entrants are teams (`tournament.entrantKind === 'team'`). */
  teams: boolean;
}

interface TournamentDataLike {
  bracketSlots: BracketSlot[];
  bracketSize: number;
  mainBracketSize?: number;
  byeCount?: number;
  byeSeedCount?: number;
  playInMatchCount?: number;
  hasPlayInRound?: boolean;
  bracketRounds: number;
  phaseType?: 'single_elim' | 'double_elim';
  wbRounds?: number | null;
  lbRounds?: number | null;
}

export function BracketLive({
  eventSlug,
  tournamentSlug,
  initialSlots,
  bracketSize,
  mainBracketSize,
  byeCount,
  byeSeedCount,
  playInMatchCount,
  hasPlayInRound,
  rounds,
  phaseType = 'single_elim',
  wbRounds,
  lbRounds,
  weapon,
  tournamentName,
  podium,
  podiumDecided,
  highlightSideId,
  personalView = false,
  refereeSelfKeys,
  sideColors,
  teams,
}: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [read, setRead] = useState<BracketSlot[] | null>(null);
  // In a page the phone kept, the scores of the bouts in play are old ones (ruling 1761).
  const inCopy = useKeptAt() !== null;
  const slots = useMemo(
    () => read ?? (inCopy ? initialSlots.map(withNoLiveScore) : initialSlots),
    [read, inCopy, initialSlots],
  );
  const scoresNeedNetwork = !read && inCopy && initialSlots.some((s) => isLiveStatus(s.status));
  const [showReferees, setShowReferees] = useState(personalView);
  const [, startTransition] = useTransition();

  async function refresh() {
    try {
      // Resolve client-side — the public (browser-reachable) URL.
      const apiUrl = getPublicApiUrl();
      const res = await fetch(
        `${apiUrl}/api/v1/events/${encodeURIComponent(eventSlug)}/tournaments/${encodeURIComponent(tournamentSlug)}/standings`,
        { cache: 'no-store' },
      );
      if (!res.ok) return;
      const data = (await res.json()) as TournamentDataLike;
      startTransition(() => setRead(data.bracketSlots));
    } catch {
      // Swallow — keep the previous slot data.
    }
  }

  // A copy asks at once: a channel that connects at the first try reads nothing.
  useEffect(() => {
    if (inCopy) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page is known to be a copy
  }, [inCopy]);

  // Flag-aware (disable_realtime kill-switch) + polling fallback on WS loss.
  const slotIds = initialSlots.map((s) => s.id);
  const channelStatus = useRealtimeWithFallback({
    channelName: `bracket-${tournamentSlug}`,
    table: 'matches',
    filter: `bracket_slot_id=in.(${slotIds.join(',')})`,
    enabled: slotIds.length > 0,
    onEvent: () => void refresh(),
    onFallbackPoll: () => void refresh(),
  });

  // Personal space only (highlightSideId / refereeSelfKeys are set on the
  // /me view, never on the public /e page): the bracket slot to scroll into view.
  // Fighters land on their FURTHEST-round slot (their current position); referees
  // — who have no registration — fall back to the EARLIEST-round match they're
  // assigned to (their next duty). Switch the `>`/`<` comparisons to flip which.
  const targetSlotId = useMemo(() => {
    let fighter: { id: string; round: number } | null = null;
    if (highlightSideId) {
      for (const s of slots) {
        const mine =
          isOwnSide(s.redSideId, highlightSideId) || isOwnSide(s.blueSideId, highlightSideId);
        if (mine && (!fighter || s.round > fighter.round)) fighter = { id: s.id, round: s.round };
      }
    }
    if (fighter) return fighter.id;

    // refereeSelfKeys are `refereeRowKey`s → the slot id is the part before "::".
    if (refereeSelfKeys && refereeSelfKeys.size > 0) {
      const mySlotIds = new Set(Array.from(refereeSelfKeys, (k) => k.split('::')[0]));
      let referee: { id: string; round: number } | null = null;
      for (const s of slots) {
        if (mySlotIds.has(s.id) && (!referee || s.round < referee.round))
          referee = { id: s.id, round: s.round };
      }
      if (referee) return referee.id;
    }

    return null;
  }, [slots, highlightSideId, refereeSelfKeys]);

  // Center the viewer's match on landing. Fires ONCE (ref guard) so realtime
  // score refreshes don't re-yank the scroll. `inline: 'center'` scrolls the
  // bracket's own overflow-x container so the viewer's column centers; a brief
  // gold pulse (inline box-shadow, cleared after 2s) helps locate the card in a
  // wide grid — applied here rather than in the shared MatchCard so admin/public
  // styling is untouched. Re-fires when the (initially hidden) Bracket tab opens.
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!targetSlotId) return;
    const panel = document.getElementById('panel-bracket');
    let raf = 0;
    let timer = 0;

    const focus = () => {
      if (focusedRef.current) return;
      const el = document.querySelector<HTMLElement>(`[data-bracket-slot-id="${targetSlotId}"]`);
      if (!el || el.offsetParent === null) return; // hidden tab → wait
      focusedRef.current = true;
      raf = requestAnimationFrame(() => scrollTo(el, { block: 'nearest', inline: 'center' }));
      el.style.boxShadow = '0 0 0 2px #f59e0b, 0 0 0 6px rgba(245,158,11,0.25)';
      timer = window.setTimeout(() => {
        el.style.boxShadow = '';
      }, 2000);
    };

    focus();

    let observer: MutationObserver | undefined;
    if (panel && !focusedRef.current) {
      observer = new MutationObserver(() => {
        if (!panel.hasAttribute('hidden')) focus();
      });
      observer.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    }

    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
      observer?.disconnect();
    };
  }, [targetSlotId]);

  function onMatchClick(matchId: string | null) {
    if (!matchId) return;
    router.push(`/e/${eventSlug}/match/${matchId}`);
  }

  const adminShapeSlots: BracketSlotData[] = slots.map((s) => ({
    id: s.id,
    round: s.round,
    position: s.position,
    redFighterName: s.redFighterName,
    blueFighterName: s.blueFighterName,
    redClubAbbrev: s.redClubAbbrev,
    blueClubAbbrev: s.blueClubAbbrev,
    redScore: s.redScore,
    blueScore: s.blueScore,
    // A duel bout's card prints its duels won (call 37): the card reads these, not the scores.
    redRoundWins: s.redRoundWins,
    blueRoundWins: s.blueRoundWins,
    duels: s.duels,
    // The card bolds the RECORDED winner: a forfeit or an override can make the higher score the
    // loser. The side ids and the typed sides come from the wire as they are.
    redSideId: s.redSideId,
    blueSideId: s.blueSideId,
    winnerSideId: s.winnerSideId,
    red: s.red,
    blue: s.blue,
    status: s.status,
    matchId: s.matchId,
    liceName: s.liceName,
    // The card shows `roleLabel`: the public site's one wording of a role, never its id.
    referees: s.referees.map((r) => ({
      ...r,
      roleLabel: refereeRoleLabel(r.roleLabel, t),
    })),
  }));

  const hasReferees = adminShapeSlots.some((s) => (s.referees?.length ?? 0) > 0);

  // Extract the bronze final so BracketView renders it separately
  // below the gold final — without this split, both finals collapse
  // to a single card at the SF midpoint and the bronze disappears.
  // A double-elimination bracket keeps every slot in the main lanes.
  const { bronze, mainSlots } = extractBronzeMatch(adminShapeSlots, phaseType);

  return (
    <div
      role="region"
      aria-label={t('publicApp.tournament.bracket.regionLabel')}
      aria-live="polite"
    >
      {podium && podiumDecided && (
        <div className="mb-6 rounded-xl border border-border bg-surface p-4 shadow-sm">
          <MedalPodium
            podium={podium}
            showBronze={!!podium.bronze || !!podium.fourth}
            labels={podiumLabels(t)}
          />
        </div>
      )}
      {scoresNeedNetwork && (
        <p className="mb-4 text-sm text-foreground-secondary">{t('publicApp.noNetwork.live')}</p>
      )}
      {hasReferees && (
        <div className="mb-4 flex justify-end">
          <button
            type="button"
            onClick={() => setShowReferees((v) => !v)}
            aria-pressed={showReferees}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold text-foreground-secondary transition-colors hover:border-muted hover:text-foreground"
          >
            {showReferees
              ? t('publicApp.tournament.bracket.hideReferees')
              : t('publicApp.tournament.bracket.showReferees')}
          </button>
        </div>
      )}
      {/* No outer overflow-x-auto here — BracketView has its own
          internal scroll container. Nesting two overflow:auto
          parents caused the connector SVG's ResizeObserver to
          observe stale dimensions and render empty paths on
          first paint (admin uses a single non-scrolling wrapper
          and renders connectors fine). */}
      <BracketView
        slots={mainSlots}
        rounds={rounds}
        bracketSize={bracketSize}
        weapon={weapon}
        tournamentName={tournamentName}
        bracketConfig={{
          phaseType,
          rounds,
          wbRounds: wbRounds ?? undefined,
          lbRounds: lbRounds ?? undefined,
        }}
        bronzeMatch={bronze}
        redColor={(sideColors?.red ?? 'red') as ColorToken}
        blueColor={(sideColors?.blue ?? 'blue') as ColorToken}
        onMatchClick={onMatchClick}
        roundGapClass="gap-24"
        armed={bracketArmed({ hasRead: read !== null, channelStatus, inCopy })}
        highlightSideId={highlightSideId}
        youLabel={t('publicApp.me.hub.youChip')}
        t={t}
        showReferees={showReferees}
        refereeSelfKeys={refereeSelfKeys}
      />
      <p className="mt-4 text-xs text-muted">
        {t(
          teams
            ? 'publicApp.tournament.bracket.summarySizeTeam'
            : 'publicApp.tournament.bracket.summarySize',
          { count: bracketSize },
        )}
        {mainBracketSize &&
          mainBracketSize !== bracketSize &&
          ` · ${t('publicApp.tournament.bracket.summaryMain', { count: mainBracketSize })}`}
        {hasPlayInRound && playInMatchCount
          ? ` · ${t('publicApp.tournament.bracket.summaryPlayIn', { count: playInMatchCount })}`
          : ''}
        {byeCount ? ` · ${t('publicApp.tournament.bracket.summaryByes', { count: byeCount })}` : ''}
        {byeSeedCount
          ? ` · ${t('publicApp.tournament.bracket.summarySeeded', { count: byeSeedCount })}`
          : ''}
      </p>
    </div>
  );
}
