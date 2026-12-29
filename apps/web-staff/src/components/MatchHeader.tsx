'use client';

/**
 * MatchHeader — light-chrome top strip of the bout screen, on one row:
 *   ← Back · match code · round and venues chips · Tournament · phase · piste
 *   Previous / next · Call · theme · external display · ⋯ Match actions
 * and the gear line under it when the bout has one.
 *
 * It names nobody: each Fighter's name stands on that Fighter's column, once.
 *
 * In the default `hybrid` theme the header sits on a light surface even though
 * the central scoring zone below stays dark — operator decided "hybrid: light
 * chrome, dark scoring area" for visual unity with the admin app. That is why
 * the root element carries its own data-theme: semantic tokens inherit, so a
 * region that differs from <body> needs a scope to override with. The value is
 * no longer pinned — see src/theme/theme.ts for the mode → scope table.
 */

import { useEffect } from 'react';
import Link from 'next/link';
import type { SeriesPlan, TournamentScoringConfig } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { useScoringTheme } from '../theme/ThemeProvider';
import { ThemeSwitcher } from '../theme/ThemeSwitcher';
import { duelPillWords, sideStyle, roundLabel } from '@myclash/ui';
import { CallButton } from './CallButton';
import { CornerDot } from './CornerDot';
import { NeighbourBouts } from './NeighbourBouts';
import type { NextMatchInfo } from '@myclash/ui';
import {
  displayUrlForMatch,
  isExternalHref,
  openScoreboardPopup,
  padPath,
  retargetScoreboardPopupIfOpen,
} from '../lib/nav';
import type { MatchGear } from '@myclash/types/match-gear';
import { useMatchGear } from '../lib/useMatchGear';
import { GearSideChips, type onPisteOfSides } from './GearSideChips';

interface MatchHeaderProps {
  matchId: string;
  matchCode: string;
  /** Header context line: Tournament · Pool · Piste (from match summary). */
  tournamentName?: string | null;
  poolName?: string | null;
  /** Round token for bracket / Swiss matches, which carry no pool. */
  roundToken?: string | null;
  liceName?: string | null;
  redName: string;
  blueName: string;
  config: TournamentScoringConfig;
  /** Lice id — back-link destination + next-match query. */
  liceId: string | null;
  /** Returns href for next-match navigation. Defaults to /matches/[id]. */
  buildMatchHref?: (matchId: string) => string;
  /** Optional override for back-link href (otherwise /lices/[liceId]). */
  backHref?: string | null;
  externalDisplayUrl?: string | null;
  /**
   * The bouts either side of this one in the lice queue.
   *
   * Passed in rather than fetched. `MatchView` already calls
   * `useAdjacentMatches` for the result overlay's "Next match →" action, and
   * this header called it again with the same arguments — so `/neighbors` was
   * fetched TWICE on every scored hit, both copies keyed on the same refresh.
   */
  previous: NextMatchInfo | null;
  next: NextMatchInfo | null;
  /** Called when ⚙ Corrections is tapped. */
  onOpenCorrections: () => void;
  /** The bout runs rounds (`usePadRounds`' `isBestOf`): the round counter chip shows. */
  roundsRun: boolean;
  /** The screen's one plan: a series of duels counts duels against its count, then the extra. */
  plan: SeriesPlan;
  /** Best-of-N round state, for the chip. */
  bestOf?: number;
  currentRound?: number;
  redRoundWins?: number;
  blueRoundWins?: number;
  /** The venues won in the open round, over the venues a round runs to. Null: a points bout. */
  venues?: { won: number; total: number } | null;
  /** Who is on for each side, marked on the gear line (ruling 1185). */
  onPiste: ReturnType<typeof onPisteOfSides>;
}

export function MatchHeader({
  matchId,
  matchCode,
  tournamentName,
  poolName,
  roundToken,
  liceName,
  redName,
  blueName,
  config,
  liceId,
  buildMatchHref = (id) => `/matches/${id}`,
  backHref,
  externalDisplayUrl,
  previous,
  next,
  onOpenCorrections,
  roundsRun,
  plan,
  bestOf = 1,
  currentRound = 1,
  redRoundWins = 0,
  blueRoundWins = 0,
  venues = null,
  onPiste,
}: MatchHeaderProps) {
  const { t } = useI18n();
  const { chromeScope } = useScoringTheme();
  // Tournament · Phase · Piste — skips any part that's missing. Bracket and
  // Swiss matches have no pool, and used to leave the phase slot empty; they
  // fill it from the round token instead, named the same way the TV names it.
  //
  // Truthiness, not `??`: GET /matches/:id/summary returns poolName as '' for a
  // non-pool match (the TV's endpoint returns null), and an empty string is not
  // nullish — `??` would keep it and the phase would never appear here at all.
  const phaseLabel = poolName?.trim() ? poolName : roundLabel(roundToken, t);
  const contextLine = [tournamentName, phaseLabel, liceName]
    .filter((p): p is string => !!p && p.trim().length > 0)
    .join(' · ');
  // The round chip's words: a series of duels counts its duels, then the extra duel past its count,
  // in the duel pill's words (one owner with the TV, `duelPillWords`).
  const chipWords = plan.duels
    ? duelPillWords({ current: currentRound, total: plan.rounds }, t)
    : t('scoring.rounds.counter', { current: String(currentRound), total: String(bestOf) });

  // The projection URL for the match currently on the pad (the passed
  // externalDisplayUrl is pinned to whichever match the admin proxied in, so
  // re-derive it per match). If the operator has an external-display popup
  // open, retarget it whenever we land on a new match so the projector follows.
  const displayUrl = displayUrlForMatch(externalDisplayUrl, matchId);
  useEffect(() => {
    if (displayUrl) retargetScoreboardPopupIfOpen(displayUrl);
  }, [displayUrl]);

  const resolvedBackHref = backHref ?? padPath(liceId ? `/lices/${liceId}` : '/lices');
  // An absolute `?return=` target is a different app behind the same origin
  // (admin), so it needs a real browser navigation — a Next <Link> would try
  // to client-route it inside web-staff and 404. The in-app /lices fallback
  // stays a <Link> for SPA navigation.
  const backIsExternal = isExternalHref(resolvedBackHref);
  const backClassName =
    'inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold text-foreground-secondary hover:border-muted hover:bg-background';
  const redStyle = sideStyle(config, 'red');
  const blueStyle = sideStyle(config, 'blue');
  const gear = useMatchGear(matchId);

  return (
    // Own data-theme because the chrome may differ from <body>: under `hybrid`
    // this is light over a dark pad — you read it between bouts, not
    // mid-exchange. Without the scope the body's tokens inherit straight
    // through, which is why this file used to hardcode slate-*.
    <header
      data-theme={chromeScope}
      className="border-b border-border bg-surface text-foreground px-4 py-2"
    >
      <div className="mx-auto flex max-w-(--pad-width) flex-wrap items-center gap-x-3 gap-y-2">
        {backIsExternal ? (
          <a href={resolvedBackHref} className={backClassName}>
            ← {t('scoring.lice.backToMatchList')}
          </a>
        ) : (
          <Link href={resolvedBackHref} className={backClassName}>
            ← {t('scoring.lice.backToMatchList')}
          </Link>
        )}
        {matchCode && (
          <span className="rounded-full border border-warning/40 bg-warning/10 px-3 py-0.5 font-mono text-sm font-bold tracking-widest text-warning">
            {matchCode}
          </span>
        )}
        {roundsRun && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-info/40 bg-info/10 px-3 py-0.5 text-xs font-bold text-info">
            {chipWords}
            <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-foreground">
              <CornerDot hex={redStyle.border} />
              {redRoundWins}
              <span className="mx-0.5">–</span>
              {blueRoundWins}
              <CornerDot hex={blueStyle.border} />
            </span>
          </span>
        )}
        {venues && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-info/40 bg-info/10 px-3 py-0.5 text-xs font-bold tabular-nums text-info">
            {t('scoring.rounds.venuesCounter', {
              won: String(venues.won),
              total: String(venues.total),
            })}
          </span>
        )}
        {contextLine && <span className="text-xs font-semibold text-muted">{contextLine}</span>}

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <NeighbourBouts
            previous={previous}
            next={next}
            config={config}
            buildMatchHref={buildMatchHref}
          />
          <CallButton />
          <ThemeSwitcher />
          {displayUrl && (
            <button
              type="button"
              onClick={() => openScoreboardPopup(displayUrl)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold text-foreground-secondary hover:border-muted hover:bg-background"
            >
              ↗ {t('scoring.lice.externalDisplay')}
            </button>
          )}
          <button
            type="button"
            data-testid="open-corrections"
            onClick={onOpenCorrections}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold text-foreground-secondary hover:border-muted hover:bg-background"
          >
            ⋯ {t('scoring.lice.matchActions')}
          </button>
        </div>
      </div>
      <GearLine gear={gear} redName={redName} blueName={blueName} onPiste={onPiste} />
    </header>
  );
}

/**
 * The gear-check standing of the two sides in front of the referee: each
 * Fighter, or each named member of a team (`GearSideChips`).
 *
 * 0175's own header says a gear result "is displayed where the referee already
 * looks, prominently enough that it cannot be missed and passively enough that
 * it stops nothing" — this is that display, and it stays informational: no
 * button, no block, no confirmation. The referee decides.
 *
 * Every state is named, including "not checked". Hiding the line on a pass
 * would make its absence ambiguous — passed, unchecked, or simply offline —
 * and the one reading a referee must not have to guess at is whether a fighter
 * was cleared.
 *
 * Renders nothing at all while `gear` is null, which includes every offline
 * case. See useMatchGear.
 */
function GearLine({
  gear,
  redName,
  blueName,
  onPiste,
}: {
  gear: MatchGear | null;
  redName: string;
  blueName: string;
  onPiste: MatchHeaderProps['onPiste'];
}) {
  const { t } = useI18n();
  if (!gear) return null;

  return (
    <p className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs">
      <span className="font-semibold text-muted">
        {t('scoring.gear.padLabel')}
        {gear.weaponName ? ` · ${gear.weaponName}` : ''}
      </span>
      <GearSideChips name={redName} side={gear.red} onPiste={onPiste.red} />
      <GearSideChips name={blueName} side={gear.blue} onPiste={onPiste.blue} />
    </p>
  );
}
