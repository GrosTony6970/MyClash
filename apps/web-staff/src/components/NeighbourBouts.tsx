'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { TournamentScoringConfig } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { Modal, sideStyle, TeamChip, type NextMatchInfo } from '@myclash/ui';
import { CornerDot } from './CornerDot';

interface NeighbourBoutsProps {
  /** The bouts either side of this one in the piste's queue, read once by `MatchView`. */
  previous: NextMatchInfo | null;
  next: NextMatchInfo | null;
  config: TournamentScoringConfig;
  buildMatchHref: (matchId: string) => string;
}

/**
 * The bouts before and after this one, behind one button of the header: they are read between
 * two bouts, and took the height of the hit buttons when they stood on the pad.
 *
 * No button while the bout has no neighbour: it would open an empty window.
 */
export function NeighbourBouts({ previous, next, config, buildMatchHref }: NeighbourBoutsProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!previous && !next) return null;

  return (
    <>
      <button
        type="button"
        data-testid="open-neighbours"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold text-foreground-secondary hover:border-muted hover:bg-background"
      >
        {t('scoring.lice.neighbourBouts')}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('scoring.lice.neighbourBouts')}>
        <div className="flex flex-col gap-3">
          {previous && (
            <NeighbourTile
              bout={previous}
              label={`◂ ${t('scoring.lice.previousMatchLabel')}`}
              href={buildMatchHref(previous.id)}
              config={config}
              onOpen={() => setOpen(false)}
            />
          )}
          {next && (
            <NeighbourTile
              bout={next}
              label={`${t('scoring.lice.nextMatchLabel')} ▸`}
              href={buildMatchHref(next.id)}
              config={config}
              onOpen={() => setOpen(false)}
            />
          )}
        </div>
      </Modal>
    </>
  );
}

/** One neighbour: a link that opens it, with each side's corner, team chip, name and club. */
export function NeighbourTile({
  bout,
  label,
  href,
  config,
  onOpen,
}: {
  bout: NextMatchInfo;
  label: string;
  href: string;
  config: TournamentScoringConfig;
  /** The next bout is drawn on this same screen: the window must not stay open over it. */
  onOpen?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onOpen}
      className="block w-full rounded-lg border border-border bg-surface px-3 py-2 text-left hover:border-muted hover:bg-background"
    >
      <p className="text-xs font-bold uppercase tracking-widest text-muted">{label}</p>
      <p className="mt-0.5 text-sm font-semibold leading-tight text-foreground">
        <CornerDot hex={sideStyle(config, 'red').border} className="mr-1.5" />
        <TeamChip colour={bout.redColour ?? null} />
        {bout.redName}
        {bout.redClub && <span className="text-muted"> · {bout.redClub}</span>}
      </p>
      <p className="text-sm font-semibold leading-tight text-foreground">
        <CornerDot hex={sideStyle(config, 'blue').border} className="mr-1.5" />
        <TeamChip colour={bout.blueColour ?? null} />
        {bout.blueName}
        {bout.blueClub && <span className="text-muted"> · {bout.blueClub}</span>}
      </p>
    </Link>
  );
}
