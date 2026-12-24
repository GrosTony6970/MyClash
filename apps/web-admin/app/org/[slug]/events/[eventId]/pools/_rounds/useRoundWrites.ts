'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import type { ApiFailure } from '@myclash/api-client';
import type { PoolRound, PoolRoundTie } from '@myclash/types/tournament-format';
import { foughtBoutsAtStake } from '@/lib/discard-refusal';
import type { OverBlock } from '@/components/OverBlockNotice';
import {
  codeOf,
  deleteRound,
  drawRound,
  prepareRound,
  refusalSentence,
  sizeBody,
  sizeOutsideRule,
  type RoundSize,
} from './round-actions';

type DrawBody = Parameters<typeof drawRound>[2];

/**
 * A write's busy flag, a refusal said in words, a plain write that reads the page again, and a Pool
 * size outside the rule said before anything is sent (ruling 68).
 */
function useBusyWrite(onChanged: () => void, team: boolean) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async <R>(write: () => Promise<R>): Promise<R> => {
    setBusy(true);
    const r = await write();
    setBusy(false);
    return r;
  };
  const say = (r: ApiFailure) => {
    const message = refusalSentence(r, t, t('admin.common.saveFailed'), team);
    if (message) toast.error(message);
  };
  const write = async (send: () => ReturnType<typeof prepareRound>) => {
    const r = await run(send);
    if (r.ok) return onChanged();
    say(r);
  };
  const refuseSize = (body: Parameters<typeof sizeOutsideRule>[0]) => {
    if (!sizeOutsideRule(body)) return false;
    toast.error(t('organizer.tournaments.poolRounds.rule.poolSize'));
    return true;
  };
  return { busy, run, say, write, refuseSize };
}

/**
 * A pool round's writes on the Pools page (S2 part 2, Task 16): prepare, draw (first or again),
 * delete. Each refusal is said in words.
 */
export function useRoundWrites(
  tournamentId: string,
  round: PoolRound,
  onChanged: () => void,
  /** A draw answered with the next line's ties (S2 part 3): the page shows them. */
  onTies: (ties: PoolRoundTie[]) => void = () => {},
  /** A team Tournament: a refusal that names a Fighter is said of a team (slice 6 part 2). */
  team = false,
) {
  const writes = useBusyWrite(onChanged, team);
  const { busy, write, refuseSize } = writes;
  const drawing = useRoundDraw(tournamentId, round, onChanged, onTies, writes);
  return {
    busy,
    prepare: async (size: RoundSize, tiered: boolean) => {
      if (refuseSize(sizeBody(size, tiered))) return;
      await write(() => prepareRound(tournamentId, round, size, tiered));
    },
    remove: () => write(() => deleteRound(tournamentId, round)),
    ...drawing,
  };
}

/**
 * The draw, first or again. A new draw over fought bouts asks first, naming how many
 * (`foughtAtStake`): its yes sends that count (the owner's, as Generate Pools).
 *
 * The race named: another organiser drew the round meanwhile. The draw is refused
 * `round_already_drawn`, the page says so and reads the round again. It reads it again after any other
 * refusal or fault too: the draw may have landed and its answer been lost (ruling 1089).
 */
function useRoundDraw(
  tournamentId: string,
  round: PoolRound,
  onChanged: () => void,
  onTies: (ties: PoolRoundTie[]) => void,
  { run, say, refuseSize }: ReturnType<typeof useBusyWrite>,
) {
  const { t } = useI18n();
  const toast = useToast();
  const [asked, setAsked] = useState<{ body: DrawBody; fought: number } | null>(null);
  /** The warning at the last draw (ruling 76): its bouts outgrow their programme block. */
  const [overBlock, setOverBlock] = useState<OverBlock>(null);

  async function draw(body: DrawBody) {
    setAsked(null);
    if (refuseSize(body)) return;
    const r = await run(() => drawRound(tournamentId, round, body));
    if (r.ok) {
      toast.success(t('organizer.pools.rounds.drawnToast', { round }));
      setOverBlock((r.data as { overBlock?: OverBlock }).overBlock ?? null);
      return onChanged();
    }
    const fought = foughtBoutsAtStake(r);
    if (fought !== null) return setAsked({ body, fought });
    // A first draw met another one, or a new draw read a drawn_at another draw has replaced.
    if (codeOf(r) === 'round_already_drawn') {
      toast.error(t('organizer.pools.rounds.drawnMeanwhile', { round }));
      return onChanged();
    }
    const ties = r.kind === 'http' ? r.details?.['ties'] : undefined;
    if (codeOf(r) === 'tie_at_cut' && Array.isArray(ties)) onTies(ties as PoolRoundTie[]);
    say(r);
    onChanged();
  }

  return {
    foughtAtStake: asked?.fought ?? null,
    overBlock,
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
