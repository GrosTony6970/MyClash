'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal, useConfirm } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { boutPlanOf } from '@myclash/types';
import {
  boutEntryCount,
  discardBoutQuestion,
  discardQuestion,
  entryLabel,
  heldBoutLine,
  heldWaitingLine,
  heldWhoLine,
} from '../lib/held-hit';
import { heldReason } from '../lib/refusal-copy';
import { canSendAgain } from '../offline/can-send-again';
import { keptBout } from '../offline/kept-bout';
import { getRejected } from '../offline/outbox';
import type { RejectedEntry } from '../offline/db';
import { waitingBehind } from '../offline/press-queue';
import type { SyncEngine } from '../offline/sync';

/** How many rows of its bout wait behind each held row, by the row's id. */
async function countWaiting(held: RejectedEntry[]): Promise<Map<number, number>> {
  const behind = new Map<number, number>();
  for (const entry of held) {
    if (entry.id === undefined) continue;
    behind.set(entry.id, await waitingBehind(entry));
  }
  return behind;
}

/**
 * The bouts of the held rows that run a series of duels: the plan of the copy the tablet keeps,
 * by the bout screen's rule (`boutPlanOf` on the bout's own rules, call 42). A row's words then
 * say "duel" (`heldReason`). A bout with no copy kept says "round", as before slice 6.
 */
async function duelBoutsOf(held: readonly RejectedEntry[]): Promise<Set<string>> {
  const duels = new Set<string>();
  for (const matchId of new Set(held.map((entry) => entry.matchId))) {
    const match = (await keptBout(matchId))?.match;
    if (!match) continue;
    const bout = {
      bestOf: match.bestOf ?? null,
      phaseType: match.phaseType ?? null,
      matchNumberLabel: match.matchNumberLabel,
    };
    if (boutPlanOf(bout, match.rules?.matchFormat).duels) duels.add(matchId);
  }
  return duels;
}

/** What the inbox reads beside the held rows: the rows behind each, and the bouts of duels. */
interface Around {
  behind: Map<number, number>;
  duelBouts: Set<string>;
}

const NOTHING_AROUND: Around = { behind: new Map(), duelBouts: new Set() };

async function aroundOf(held: RejectedEntry[]): Promise<Around> {
  return { behind: await countWaiting(held), duelBouts: await duelBoutsOf(held) };
}

/**
 * Loading the held entries and acting on one.
 *
 * Both actions go through the SyncEngine rather than the Dexie store directly,
 * so the network bar's count and this list cannot disagree — the engine's
 * emit() re-derives 'error' from whatever is still held.
 *
 * "Discard all of this match" counts its entries from the list on screen: what
 * the question names is kept from the tap.
 */
function useQuarantineActions(open: boolean, syncEngine: SyncEngine) {
  const { t } = useI18n();
  const { confirm, confirmDialog } = useConfirm();
  const [entries, setEntries] = useState<RejectedEntry[]>([]);
  const [around, setAround] = useState<Around>(NOTHING_AROUND);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    const held = await getRejected();
    const next = await aroundOf(held);
    setEntries(held);
    setAround(next);
  }, []);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async read resolves after the store responds
    void load();
    // The list above is read from the store; the bar must say the same.
    void syncEngine.refreshState();
  }, [open, load, syncEngine]);

  async function run(id: number | undefined, action: (id: number) => Promise<unknown>) {
    if (id === undefined) return;
    setBusyId(id);
    try {
      await action(id);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  const handleRetry = (entry: RejectedEntry) =>
    run(entry.id, (id) => syncEngine.retryRejectedEntry(id));

  async function handleDiscard(entry: RejectedEntry) {
    if (!(await confirm(discardQuestion(entry, t)))) return;
    await run(entry.id, (id) => syncEngine.discardRejectedEntry(id));
  }

  async function handleDiscardBout(entry: RejectedEntry) {
    const count = boutEntryCount(entry, entries, around.behind.get(entry.id ?? -1) ?? 0);
    if (!(await confirm(discardBoutQuestion(count, t)))) return;
    await run(entry.id, (id) => syncEngine.discardRejectedBout(id));
  }

  return { entries, around, busyId, confirmDialog, handleRetry, handleDiscard, handleDiscardBout };
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** Which bout, and who scored: what a held hit is read out from (ruling 243). */
function HeldNames({ entry, t }: { entry: RejectedEntry; t: Translate }) {
  const lines = [heldBoutLine(entry), heldWhoLine(entry, t)].filter((line) => line !== null);
  return lines.map((line) => (
    <p key={line} className="mt-1 text-sm">
      {line}
    </p>
  ));
}

/**
 * Why the row is held: the server's own words, unless the pad knows the
 * refusal by its code. A 400 carries a real message; only 5xx is scrubbed, and
 * a scrubbed one would say so. Under it, for a held press, the rows of its
 * bout that wait behind it.
 */
function HeldReason({
  entry,
  waiting,
  duels,
  t,
}: {
  entry: RejectedEntry;
  waiting: number;
  /** Its bout runs a series of duels (`duelBoutsOf`). */
  duels: boolean;
  t: Translate;
}) {
  const behind = heldWaitingLine(waiting, t);
  return (
    <>
      <p className="mt-1 text-sm text-danger">{heldReason(entry, t, duels)}</p>
      {behind && (
        <p data-testid="quarantine-waiting" className="mt-1 text-sm font-semibold">
          {behind}
        </p>
      )}
    </>
  );
}

/** One held exchange: what it was, when it was refused, and the way out. */
function QuarantineRow({
  entry,
  waiting,
  duels,
  busy,
  onRetry,
  onDiscard,
  onDiscardBout,
  t,
}: {
  entry: RejectedEntry;
  /** The rows of its bout that wait behind it. */
  waiting: number;
  /** Its bout runs a series of duels: its words say "duel". */
  duels: boolean;
  busy: boolean;
  onRetry: () => void;
  onDiscard: () => void;
  onDiscardBout: () => void;
  t: Translate;
}) {
  return (
    <li data-testid="quarantine-row" className="rounded-lg border border-border bg-surface p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-bold uppercase tracking-wide">{entryLabel(entry, t)}</span>
        <span className="text-xs text-muted">
          {new Date(entry.rejectedAt).toLocaleTimeString()}
        </span>
      </div>
      <HeldNames entry={entry} t={t} />
      <HeldReason entry={entry} waiting={waiting} duels={duels} t={t} />
      <RowActions
        retry={canSendAgain(entry)}
        discardBout={waiting > 0}
        busy={busy}
        onRetry={onRetry}
        onDiscard={onDiscard}
        onDiscardBout={onDiscardBout}
        t={t}
      />
    </li>
  );
}

const DISCARD_BUTTON =
  'min-h-[44px] rounded-lg border border-border px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:border-danger hover:text-danger disabled:opacity-50';

/**
 * The ways out of a held row. Retry first: the shared dialog gives its focus
 * to the first live button, and the two that delete stay behind it. "Discard
 * all of this match" only with a row of the bout waiting behind this one:
 * with none, Discard is the same act.
 */
function RowActions({
  retry,
  discardBout,
  busy,
  onRetry,
  onDiscard,
  onDiscardBout,
  t,
}: {
  retry: boolean;
  discardBout: boolean;
  busy: boolean;
  onRetry: () => void;
  onDiscard: () => void;
  onDiscardBout: () => void;
  t: Translate;
}) {
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {retry && (
        <button
          type="button"
          disabled={busy}
          onClick={onRetry}
          className="min-h-[44px] flex-1 rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-50"
        >
          {t('scoring.quarantine.retry')}
        </button>
      )}
      <button type="button" disabled={busy} onClick={onDiscard} className={DISCARD_BUTTON}>
        {t('scoring.quarantine.discard')}
      </button>
      {discardBout && (
        <button
          type="button"
          data-testid="quarantine-discard-bout"
          disabled={busy}
          onClick={onDiscardBout}
          className={DISCARD_BUTTON}
        >
          {t('scoring.quarantine.discardBout')}
        </button>
      )}
    </div>
  );
}

/**
 * The operator's view of exchanges the server refused.
 *
 * The store has always held these — `db.ts` calls the table "held for the
 * operator to retry" and the sync bar has always counted them — but there was
 * no way to SEE one. So the bar reported "2 hits refused" and the only
 * available action was retry-everything, with no way to learn what had been
 * refused or why. This is the missing half.
 *
 * Every action goes through the SyncEngine, never the Dexie store directly, so
 * the bar's count and this list cannot disagree.
 */
export function QuarantineInbox({
  open,
  onClose,
  syncEngine,
}: {
  open: boolean;
  onClose: () => void;
  syncEngine: SyncEngine;
}) {
  const { t } = useI18n();
  const { entries, around, busyId, confirmDialog, handleRetry, handleDiscard, handleDiscardBout } =
    useQuarantineActions(open, syncEngine);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="lg"
        title={t('scoring.quarantine.title')}
        description={t('scoring.quarantine.intro')}
      >
        {entries.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{t('scoring.quarantine.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-3" data-testid="quarantine-list">
            {entries.map((entry) => (
              <QuarantineRow
                key={entry.id}
                entry={entry}
                waiting={around.behind.get(entry.id ?? -1) ?? 0}
                duels={around.duelBouts.has(entry.matchId)}
                busy={busyId === entry.id}
                onRetry={() => void handleRetry(entry)}
                onDiscard={() => void handleDiscard(entry)}
                onDiscardBout={() => void handleDiscardBout(entry)}
                t={t}
              />
            ))}
          </ul>
        )}
      </Modal>
      {confirmDialog}
    </>
  );
}
