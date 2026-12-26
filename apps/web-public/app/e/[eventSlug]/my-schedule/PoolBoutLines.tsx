'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { ReadFailed } from '@/components/me/ReadFailed';
import { resolveMatchWinner } from '@myclash/types';
import { knownBoardOf } from '@myclash/types/screen-board';
import { ScoreLine } from './ScoreLine';
import type { PoolBout } from './use-whole-pools';

/** What the card of another Fighter's bout says, under its time. */
export function PoolBoutLines({ bout }: { bout: PoolBout }) {
  const { t } = useI18n();
  const tbd = t('publicApp.mySchedule.tbd');
  const board = bout.status === 'completed' ? knownBoardOf(bout) : null;
  return (
    <>
      <p className="font-semibold text-foreground-secondary">{bout.roundCode}</p>
      <p className="text-foreground-secondary text-xs mt-0.5">
        {bout.redFighterName ?? tbd} {t('publicApp.mySchedule.vs')} {bout.blueFighterName ?? tbd}
        {bout.tournamentName && ` · ${bout.tournamentName}`}
      </p>
      {board && (
        <ScoreLine board={board} winner={resolveMatchWinner(bout)} colors={bout.sideColors} />
      )}
    </>
  );
}

/** While the rest of the Pools is read, and when it could not be. */
export function WholePoolsNotice({
  state,
  onRetry,
}: {
  state: 'loading' | 'ready' | 'failed';
  onRetry: () => void;
}) {
  const { t } = useI18n();
  if (state === 'ready') return null;
  if (state === 'loading') {
    return (
      <p role="status" className="mb-4 text-sm text-muted">
        {t('publicApp.mySchedule.poolsLoading')}
      </p>
    );
  }
  return (
    <div className="mb-4">
      <ReadFailed title={t('publicApp.mySchedule.poolsFailed')} onRetry={onRetry} />
    </div>
  );
}
