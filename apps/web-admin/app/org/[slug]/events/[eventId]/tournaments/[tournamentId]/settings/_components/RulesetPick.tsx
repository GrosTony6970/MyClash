'use client';

import { useId, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useConfirm, useToast } from '@myclash/ui';
import {
  apiRequest,
  failureMessage,
  isArchivedEventRefusal,
  type ApiFailure,
} from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { withPinnedVersion } from '@/lib/selectable-rulesets';
import { needsAuditOf, rulesChangeRefusal } from '@/lib/rules-change-refusal';
import type { RulesRow } from '../../../_shared/useEffectiveRules';
import { useDirtyReport } from '../../../_shared/useSavedSnapshot';
import { RepinRulesetDialog } from './RepinRulesetDialog';
import { storedRulesOf, useRepinDialog, type RulesetPair } from './useRepinDialog';
import type { Ruleset } from './useRulesetChoices';

const apiUrl = getPublicApiUrl();

const keyOf = (pair: RulesetPair) => `${pair.code}:${pair.version}`;

/** The pair a row is pinned to. */
const pairOf = (row: RulesRow): RulesetPair => ({
  code: String(row['ruleset_code'] ?? ''),
  version: String(row['ruleset_version'] ?? ''),
});

interface Props {
  tournamentId: string;
  /** The row the tab last read or saved: its pinned pair, and what a re-pin sends back. */
  row: RulesRow;
  rulesets: Ruleset[];
  /** The tab holds unsaved edits: a move replaces them, so it asks first. */
  dirty: boolean;
  readOnly: boolean;
  /** A ruleset is picked and not applied: the page asks before it is lost (O15). */
  onPendingChange: (pending: boolean) => void;
  /** The pair moved: the tab reads its rules again, which the move replaced. */
  onMoved: () => void;
}

/**
 * The Tournament's ruleset on the Match rules tab (wizard plan, D18): the pick, then "Change
 * ruleset", never the tab's Save (`useRulesetMove`).
 */
export function RulesetPick({ rulesets, readOnly, onPendingChange, ...props }: Props) {
  const { t } = useI18n();
  const id = useId();
  const pinned = pairOf(props.row);
  const [picked, setPicked] = useState<RulesetPair>(pinned);
  const pending = keyOf(picked) !== keyOf(pinned);
  useDirtyReport(pending, onPendingChange);
  const choices = withPinnedVersion(rulesets, pinned, (code, version) =>
    t('organizer.tournaments.settings.rulesetEarlierEndRules', { code, version }),
  );
  const labelOf = (pair: RulesetPair) =>
    choices.find((r) => keyOf(r) === keyOf(pair))?.label ?? pair.code;
  const move = useRulesetMove({ ...props, from: labelOf(pinned), labelOf });

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-foreground-secondary">
        {t('organizer.tournaments.settings.ruleset')}
      </label>
      <select
        id={id}
        value={keyOf(picked)}
        onChange={(e) => {
          const [code, version] = e.target.value.split(':');
          setPicked({ code: code!, version: version! });
        }}
        className="w-full rounded-md border border-border px-3 py-2 text-sm"
      >
        {choices.map((r) => (
          <option key={keyOf(r)} value={keyOf(r)}>
            {r.label}
          </option>
        ))}
      </select>
      {pending && (
        <button
          type="button"
          onClick={() => void move.change(picked)}
          disabled={readOnly}
          className="mt-2 rounded-md border border-accent px-3 py-1.5 text-sm font-semibold text-accent hover:bg-accent/10"
        >
          {t('admin.orgTournaments.changeRuleset')}
        </button>
      )}
      {move.dialogs}
    </div>
  );
}

/**
 * A move of the pair. It tries the ordinary PATCH first (a Tournament that has not started); the
 * lock's coded refusal (`rules_change_needs_audit`, its list empty: the pair moves only through
 * the re-pin) opens the audited re-pin instead. Every other refusal is said (an archived Event's
 * too, ruling 234).
 *
 * A move replaces the stored match rules (`ruleset-move-config.ts`), so with edits not saved it
 * asks first, and after it the tab reads the rules again. The race handled: an edit typed while
 * the move is out is dropped by that read, whose form is the server's answer under the new pair.
 */
function useRulesetMove({
  tournamentId,
  row,
  dirty,
  onMoved,
  from,
  labelOf,
}: Pick<Props, 'tournamentId' | 'row' | 'dirty' | 'onMoved'> & {
  from: string;
  labelOf: (pair: RulesetPair) => string;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const question = useMoveQuestion();
  const stored = storedRulesOf(row);
  const moved = (words: string) => {
    onMoved();
    toast.success(words);
  };
  const repin = useRepinDialog({
    tournamentId,
    stored,
    otherRefusal: useOwnerOnlyWords(),
    onRepinned: () => moved(t('admin.orgTournaments.repinRulesetSuccess')),
  });

  async function change(to: RulesetPair) {
    if (dirty && !(await question.ask())) return;
    const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
      method: 'PATCH',
      body: { rulesetCode: to.code, rulesetVersion: to.version },
    });
    if (r.ok) return moved(t('admin.orgTournaments.changeRulesetSuccess'));
    if (needsAuditOf(r)) return repin.open(to);
    const message = rulesChangeRefusal(r, t) ?? failureMessage(r, t, t('admin.common.saveFailed'));
    if (message) toast.error(message);
  }

  const dialogs = (
    <>
      {repin.target && (
        <RepinOf repin={repin} from={from} to={labelOf(repin.target)} name={stored.name} />
      )}
      {question.dialog}
    </>
  );
  return { change, dialogs };
}

/**
 * The words of a re-pin refusal with no rules code. A coded one is worded by the hook. The owner
 * bar's 403 carries none: the screen's own sentence names the tier the operator would need. Every
 * other refusal carries the API's reason (the hook's fallback).
 */
function useOwnerOnlyWords() {
  const { t } = useI18n();
  return (r: ApiFailure) =>
    r.kind === 'unauthenticated' && r.status === 403 && !isArchivedEventRefusal(r)
      ? t('admin.orgTournaments.repinRulesetOwnerOnly')
      : null;
}

/** The re-pin dialog of an open re-pin: from the pinned ruleset to `to`. */
function RepinOf({
  repin,
  from,
  to,
  name,
}: {
  repin: ReturnType<typeof useRepinDialog>;
  from: string;
  to: string;
  name: string;
}) {
  return (
    <RepinRulesetDialog
      fromLabel={from}
      toLabel={to}
      tournamentName={name}
      preview={repin.preview}
      previewError={repin.previewError}
      busy={repin.busy}
      error={repin.error}
      onConfirm={(words) => void repin.confirm(words)}
      onClose={repin.close}
    />
  );
}

/** "Change the ruleset?": the edits not saved on the tab are lost if the organiser goes on. */
function useMoveQuestion() {
  const { t } = useI18n();
  const { confirm, confirmDialog } = useConfirm();
  const ask = () =>
    confirm({
      title: t('organizer.tournaments.settings.rulesetMoveTitle'),
      description: t('organizer.tournaments.settings.rulesetMoveBody'),
      confirmLabel: t('admin.orgTournaments.changeRuleset'),
      cancelLabel: t('organizer.tournaments.settings.rulesetMoveKeep'),
      danger: true,
    });
  return { ask, dialog: confirmDialog };
}
