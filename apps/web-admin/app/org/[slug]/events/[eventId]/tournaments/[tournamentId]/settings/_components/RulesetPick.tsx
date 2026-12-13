'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { isArchivedEventRefusal, type ApiFailure } from '@myclash/api-client';
import {
  pairKey,
  pairOf,
  RulesetSelect,
  useRulesetMove,
  useRulesetOptions,
} from '../../../_shared/ruleset-move';
import type { RulesRow } from '../../../_shared/useEffectiveRules';
import type { Ruleset } from '../../../_shared/useRulesetChoices';
import { useDirtyReport } from '../../../_shared/useSavedSnapshot';
import { RepinRulesetDialog } from './RepinRulesetDialog';
import { storedRulesOf, useRepinDialog } from './useRepinDialog';

interface Props {
  tournamentId: string;
  /** The row the tab last read or saved: its pinned pair, and what a re-pin sends back. */
  row: RulesRow;
  rulesets: Ruleset[];
  /** The tab holds unsaved edits: a move replaces them, so it asks first. */
  dirty: boolean;
  readOnly: boolean;
  /** A save of the tab or a move is out: no second one beside it. */
  busy: boolean;
  onMoving: (moving: boolean) => void;
  /** A ruleset is picked and not applied: the page asks before it is lost (O15). */
  onPendingChange: (pending: boolean) => void;
  /** The pair moved: the tab reads its rules again, which the move replaced. */
  onMoved: () => void;
}

/**
 * The Tournament's ruleset on the Match rules tab (wizard plan, D18): the pick, then "Change
 * ruleset", never the tab's Save. A started Tournament's move goes through the audited re-pin.
 */
export function RulesetPick({ tournamentId, row, rulesets, dirty, readOnly, ...props }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const pinned = pairOf(row);
  const [picked, setPicked] = useState(pinned);
  const pending = pairKey(picked) !== pairKey(pinned);
  useDirtyReport(pending, props.onPendingChange);
  const { options, labelOf } = useRulesetOptions(rulesets, pinned);
  const stored = storedRulesOf(row);
  const repin = useRepinDialog({
    tournamentId,
    stored,
    otherRefusal: useOwnerOnlyWords(),
    onRepinned: () => {
      props.onMoved();
      toast.success(t('admin.orgTournaments.repinRulesetSuccess'));
    },
  });
  const move = useRulesetMove({
    tournamentId,
    dirty,
    onMoving: props.onMoving,
    onMoved: props.onMoved,
    onNeedsAudit: (to) => void repin.open(to),
  });

  return (
    <div>
      <RulesetSelect
        options={options}
        value={picked}
        onChange={setPicked}
        disabled={props.busy}
        help={t('organizer.tournaments.settings.rulesetHelp')}
      />
      {pending && (
        <ChangeButton onClick={() => void move.change(picked)} disabled={readOnly || props.busy} />
      )}
      {repin.target && (
        <RepinOf
          repin={repin}
          from={labelOf(pinned)}
          to={labelOf(repin.target)}
          name={stored.name}
        />
      )}
      {move.dialog}
    </div>
  );
}

function ChangeButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="mt-2 rounded-md border border-accent px-3 py-1.5 text-sm font-semibold text-accent hover:bg-accent/10"
    >
      {t('admin.orgTournaments.changeRuleset')}
    </button>
  );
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
