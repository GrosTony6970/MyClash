'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import type { ApiFailure } from '@myclash/api-client';
import type { PoolRound } from '@myclash/types/tournament-format';
import { foughtBoutsAtStake } from '@/lib/discard-refusal';
import {
  codeOf,
  deleteRound,
  drawRound,
  prepareRound,
  refusalSentence,
  type RoundSize,
} from './round-actions';

type DrawBody = Parameters<typeof drawRound>[2];

/** A write's busy flag, and a refusal said in words. */
function useBusyWrite() {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async <R>(write: () => Promise<R>): Promise<R> => {
      setBusy(true);
      const r = await write();
      setBusy(false);
      return r;
    },
    say: (r: ApiFailure) => {
      const message = refusalSentence(r, t, t('admin.common.saveFailed'));
      if (message) toast.error(message);
    },
  };
}

/**
 * A pool round's writes on the Pools page (S2 part 2, Task 16): prepare, draw (first or again),
 * delete. Each refusal is said in words. A new draw over fought bouts asks first, naming how
 * many (`foughtAtStake`): its yes sends that count (the owner's, as Generate Pools).
 *
 * The race named: another organiser drew the round meanwhile. The draw is refused
 * `round_already_drawn`, the page says so and reads the round again.
 */
export function useRoundWrites(tournamentId: string, round: PoolRound, onChanged: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const { busy, run, say } = useBusyWrite();
  const [asked, setAsked] = useState<{ body: DrawBody; fought: number } | null>(null);

  async function draw(body: DrawBody) {
    setAsked(null);
    const r = await run(() => drawRound(tournamentId, round, body));
    if (r.ok) {
      toast.success(t('organizer.pools.rounds.drawnToast', { round }));
      return onChanged();
    }
    const fought = foughtBoutsAtStake(r);
    if (fought !== null) return setAsked({ body, fought });
    // A first draw met another one, or a new draw read a drawn_at another draw has replaced.
    if (codeOf(r) === 'round_already_drawn') {
      toast.error(t('organizer.pools.rounds.drawnMeanwhile', { round }));
      return onChanged();
    }
    say(r);
  }

  async function write(send: () => ReturnType<typeof prepareRound>) {
    const r = await run(send);
    if (r.ok) return onChanged();
    say(r);
  }

  return {
    busy,
    foughtAtStake: asked?.fought ?? null,
    prepare: (size: RoundSize) => write(() => prepareRound(tournamentId, round, size)),
    remove: () => write(() => deleteRound(tournamentId, round)),
    draw,
    discard: () => {
      if (!asked?.body.again) return;
      void draw({
        ...asked.body,
        again: { ...asked.body.again, discardScoredResults: asked.fought },
      });
    },
    cancel: () => setAsked(null),
  };
}
