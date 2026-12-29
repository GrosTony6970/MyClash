'use client';

import type { TournamentScoringConfig } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { sideStyle, TeamChip, type NextMatchInfo } from '@myclash/ui';
import { CornerDot } from './CornerDot';

interface ResultFootProps {
  /** The bout after this one on the piste; null at its end. */
  nextMatch: NextMatchInfo | null;
  nextMatchHref: string | null;
  scoringConfig: TournamentScoringConfig;
  onClose: () => void;
}

/** The foot of the result screen: who fights next, then the two ways out. */
export function ResultFoot(props: ResultFootProps) {
  const { nextMatchHref, onClose } = props;
  const { t } = useI18n();
  return (
    <>
      <NextUp {...props} />
      <div className="flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] rounded-lg border-2 border-border bg-surface px-6 py-2 text-sm font-bold text-foreground-secondary hover:bg-border"
        >
          {t('scoring.result.close')}
        </button>
        {nextMatchHref && (
          <a
            href={nextMatchHref}
            className="inline-flex min-h-[44px] items-center rounded-lg border-2 border-success bg-success px-6 py-2 text-sm font-bold text-success-foreground hover:bg-success-hover"
          >
            {t('scoring.lice.nextMatchLabel')} →
          </a>
        )}
      </div>
    </>
  );
}

/** Who fights next: called while the two others leave the piste. Nothing at the end of a piste. */
function NextUp({ nextMatch, scoringConfig }: ResultFootProps) {
  const { t } = useI18n();
  if (!nextMatch) return null;
  const sides = [
    { side: 'red', name: nextMatch.redName, colour: nextMatch.redColour ?? null },
    { side: 'blue', name: nextMatch.blueName, colour: nextMatch.blueColour ?? null },
  ] as const;
  return (
    <p
      data-testid="match-result-next"
      className="mb-4 flex flex-wrap items-center justify-center gap-x-2 text-lg font-bold text-foreground"
    >
      <span className="text-sm uppercase tracking-widest text-muted">
        {t('scoring.lice.nextMatchLabel')}
      </span>
      {sides.map(({ side, name, colour }) => (
        <span key={side} className="inline-flex items-center gap-1.5">
          {side === 'blue' && <span className="mr-0.5 text-muted">{t('scoring.lice.vs')}</span>}
          <CornerDot hex={sideStyle(scoringConfig, side).border} />
          <TeamChip colour={colour} />
          {name}
        </span>
      ))}
    </p>
  );
}
