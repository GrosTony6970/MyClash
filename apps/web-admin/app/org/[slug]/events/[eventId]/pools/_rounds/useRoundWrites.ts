'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import type { ApiFailure } from '@myclash/api-client';
import type { PoolRound, PoolRoundTie } from '@myclash/types/tournament-format';
import type { ShownView } from './useShownView';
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

/** Is the panel that asked still there? One opened again since is another, with its own questions. */
function useIsOpen(): () => boolean {
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  return () => open.current;
}

/** The page these writes are on: its view, asked after an answer, and what reads it again. */
export interface RoundPage {
  view: ShownView;
  onChanged: () => void;
}

/**
 * A write's busy flag, a refusal said in words (naming its round once she left it), a plain write that
 * reads the page again, and a Pool size outside the rule said before anything is sent (ruling 68).
 */
function useBusyWrite({ view, onChanged }: RoundPage, team: boolean) {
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
    if (message) toast.error(view.said(message));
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
  page: RoundPage,
  /** A draw answered with the next line's ties (S2 part 3): the page shows them. Null: start again. */
  onTies: (ties: PoolRoundTie[] | null) => void = () => {},
  /** A team Tournament: a refusal that names a Fighter is said of a team (slice 6 part 2). */
  team = false,
) {
  const writes = useBusyWrite(page, team);
  const { busy, write, refuseSize } = writes;
  const drawing = useRoundDraw(tournamentId, round, page, onTies, writes);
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

/** The ties a refused draw leaves: the next line's, null when the picks no longer fit; else undefined. */
function tiesAfter(r: ApiFailure): PoolRoundTie[] | null | undefined {
  if (codeOf(r) === 'tie_pick_stale') return null;
  const ties = r.kind === 'http' ? r.details?.['ties'] : undefined;
  return codeOf(r) === 'tie_at_cut' && Array.isArray(ties) ? (ties as PoolRoundTie[]) : undefined;
}

/**
 * The draw, first or again. A new draw over fought bouts asks first, naming how many
 * (`foughtAtStake`): its yes sends that count (the owner's, as Generate Pools).
 *
 * The races named. Another organiser drew the round meanwhile: the draw is refused
 * `round_already_drawn`, and the page says so. The page reads the round again whatever the answer,
 * before a question too: the draw may have landed and its answer been lost (ruling 1089).
 *
 * She left the panel before the answer came (another round, Tournament or tab, even if she is back): it is
 * gone, and its question and its ties with it. She is told that a question waits, and what is said names
 * the round when she looks at another.
 */
function useRoundDraw(
  tournamentId: string,
  round: PoolRound,
  { view, onChanged }: RoundPage,
  onTies: (ties: PoolRoundTie[] | null) => void,
  { run, say, refuseSize }: ReturnType<typeof useBusyWrite>,
) {
  const { t } = useI18n();
  const toast = useToast();
  const isOpen = useIsOpen();
  const [asked, setAsked] = useState<{ body: DrawBody; fought: number } | null>(null);
  /** The warning at the last draw (ruling 76): its bouts outgrow their programme block. */
  const [overBlock, setOverBlock] = useState<OverBlock>(null);

  async function draw(body: DrawBody) {
    setAsked(null);
    if (refuseSize(body)) return;
    const r = await run(() => drawRound(tournamentId, round, body));
    onChanged();
    if (r.ok) {
      toast.success(view.said(t('organizer.pools.rounds.drawnToast', { round })));
      return setOverBlock((r.data as { overBlock?: OverBlock }).overBlock ?? null);
    }
    const fought = foughtBoutsAtStake(r);
    if (fought !== null && isOpen()) return setAsked({ body, fought });
    if (fought !== null) return toast.error(view.said(t('organizer.pools.page.questionWaits')));
    // A first draw met another one, or a new draw read a drawn_at another draw has replaced.
    if (codeOf(r) === 'round_already_drawn' && view.isShown()) {
      return toast.error(t('organizer.pools.rounds.drawnMeanwhile', { round }));
    }
    const ties = tiesAfter(r);
    if (ties !== undefined) onTies(ties);
    say(r);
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
