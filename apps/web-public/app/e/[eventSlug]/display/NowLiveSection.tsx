'use client';

/**
 * NowLiveSection — the top of the display hub.
 *
 * The operator's first question is not "where do I sign in", it is "what is
 * being fought right now, and on which screen do I put it". This block answers
 * both: one card per piste with a bout in progress, carrying the hall it stands
 * in and a link straight to that piste's kiosk.
 *
 * Liveness comes from `live-state.runningMatch` and nothing else. It is never
 * inferred from "the payload has a match" — that inference is what put merely
 * SCHEDULED bouts under a LIVE banner on three separate surfaces.
 */

import Link from 'next/link';
import { useMemo } from 'react';
import { isLiveStatus, placementLabel, type HubLice } from '@myclash/types';
import { DuelPill, FreshnessChip, ScoreNumeral, nameOrUnknown } from '@myclash/ui';
import { liveBoardOf, scoreIdentityOf } from '@myclash/types/screen-board';
import { useI18n } from '@myclash/next-i18n/client';
import { LiveCards, useLiveCards } from '../_components/LiveCards';
import {
  useLiveBoard,
  type LiveLiceState,
  type LiveMatch,
  type LiveState,
} from '../live/use-live-board';

interface Props {
  eventSlug: string;
  /** The SSR lice list — the only place the venue/area labels come from. */
  lices: HubLice[];
}

interface PisteInPlay {
  lice: LiveLiceState['lice'];
  match: LiveMatch;
}

/** One entry per piste with a bout in play, in the order of the hall. */
function pistesInPlay(state: LiveState | null): PisteInPlay[] {
  return (state?.lices ?? [])
    .flatMap((entry) => {
      const match = entry.runningMatch;
      // `isLiveStatus` is belt-and-braces: live-state already promises this
      // slot only ever holds a running or paused bout, but a reader that
      // trusts a field name over a status is exactly how scheduled bouts
      // ended up under a LIVE banner elsewhere.
      return match && isLiveStatus(match.status) ? [{ lice: entry.lice, match }] : [];
    })
    .sort((a, b) => a.lice.sortOrder - b.lice.sortOrder || a.lice.name.localeCompare(b.lice.name));
}

/** A card is a piste, not a bout: a piste that takes its next bout keeps its card (call N). */
const pisteOf = (entry: PisteInPlay) => entry.lice.id;
/** The page's colour stands behind each card: its own colour is see-through, and it glides over text. */
const LIST = 'mt-3 grid gap-3 *:rounded-lg *:bg-background sm:grid-cols-2';

export function NowLiveSection({ eventSlug, lices }: Props) {
  const { t } = useI18n();
  // The live board's reader, with the login: a club member's screen also lists the bouts of
  // its unpublished Tournaments on a test day (ruling 90). A failed read keeps the last
  // picture — a wall screen that blanks on one failed poll is worse than one thirty seconds
  // stale — and the chip says when the picture is old.
  // It polls whatever its channel says: a `matches` binding that falls out of the realtime
  // publication kills the channel with no rejoin, and this hub sits unattended on a venue screen.
  const { state, freshness, landed } = useLiveBoard(eventSlug);

  const placements = new Map(lices.map((lice) => [lice.id, lice]));
  // Built once a read: the entries keep their identity between two renders (`useLiveCards`).
  const inPlay = useMemo(() => pistesInPlay(state), [state]);
  // With the cards that fade out: the message comes after the last one has faded, not over it.
  const live = useLiveCards(eventSlug, inPlay, pisteOf, landed);

  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-lg font-semibold">{t('publicApp.display.nowLive')}</h2>
        {/* Says nothing while live, as an unattended screen should; says it when the picture is old. */}
        <FreshnessChip freshness={freshness} t={t} quietWhenLive />
      </div>
      {live.length === 0 ? (
        // Deliberately a message, not a hidden section: an operator has to be
        // able to tell "nothing running" from "this widget is broken".
        <p data-testid="now-live-empty" className="mt-2 text-sm text-muted">
          {t('publicApp.display.nowLiveEmpty')}
        </p>
      ) : (
        <LiveCards cards={live} armed={landed} className={LIST}>
          {(entry) => (
            <LiveCard
              eventSlug={eventSlug}
              liceName={entry.lice.name}
              placement={placements.get(entry.lice.id) ?? null}
              match={entry.match}
              armed={landed}
            />
          )}
        </LiveCards>
      )}
    </section>
  );
}

function LiveCard({
  eventSlug,
  liceName,
  placement,
  match,
  armed,
}: {
  eventSlug: string;
  liceName: string;
  placement: HubLice | null;
  match: LiveMatch;
  armed: boolean;
}) {
  const { t } = useI18n();
  const paused = match.status === 'paused';
  const where = placementLabel(placement?.venue?.name ?? null, placement?.area?.name ?? null);
  // A live surface (call 44): a running duel bout's points, with the duel pill.
  const board = liveBoardOf(match);
  const identity = scoreIdentityOf(match.id, board);

  return (
    <Link
      href={`/e/${eventSlug}/lice/${encodeURIComponent(liceName)}/display`}
      className="flex h-full flex-col rounded-lg border border-danger/40 bg-danger/10 p-4 transition hover:border-accent focus:outline-none focus:ring-2 focus:ring-accent"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-lg font-bold">{liceName}</span>
        {paused ? (
          <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-bold text-muted">
            {t('publicApp.live.paused')}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-danger-foreground">
            <span className="h-1.5 w-1.5 motion-safe:animate-pulse rounded-full bg-danger-foreground" />
            {t('publicApp.live.badge')}
          </span>
        )}
      </div>
      {where && <span className="mt-0.5 text-sm text-foreground-secondary">{where}</span>}
      <p className="mt-2 text-sm font-bold text-foreground">{match.roundCode}</p>
      <p className="mt-0.5 text-sm text-foreground-secondary">
        {nameOrUnknown(match.redFighterName, 'fighter', t)}{' '}
        <span className="text-xs text-foreground-secondary">{t('scoring.liveMatch.versus')}</span>{' '}
        {nameOrUnknown(match.blueFighterName, 'fighter', t)}
      </p>
      <p className="mt-1 text-sm font-bold tabular-nums text-foreground">
        <ScoreNumeral value={board.red} identity={identity} armed={armed} />
        {' – '}
        <ScoreNumeral value={board.blue} identity={identity} armed={armed} />
      </p>
      {board.pill && (
        <DuelPill
          pill={board.pill}
          t={t}
          className="mt-0.5 text-xs font-bold text-foreground-secondary"
        />
      )}
      {match.tournamentName && (
        <p className="mt-1 text-xs text-foreground-secondary">{match.tournamentName}</p>
      )}
      <span className="mt-2 text-sm font-semibold text-accent">
        {t('publicApp.display.openDisplay')} →
      </span>
    </Link>
  );
}
