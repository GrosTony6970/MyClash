'use client';

import { useId, type ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useConfirm, useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { withPinnedVersion } from '@/lib/selectable-rulesets';
import { needsAuditOf, rulesChangeRefusal } from '@/lib/rules-change-refusal';
import type { RulesRow } from './useEffectiveRules';
import type { Ruleset } from './useRulesetChoices';

/**
 * The Tournament's ruleset as a pick and as a move, for the settings Match rules tab (the pick,
 * then "Change ruleset") and the wizard's last step (the pick moves it at once, decision 20).
 */

const apiUrl = getPublicApiUrl();

/** A ruleset and the version of it a Tournament is pinned to. */
export interface RulesetPair {
  code: string;
  version: string;
}

export const pairKey = (pair: RulesetPair) => `${pair.code}:${pair.version}`;

/** The pair a row is pinned to. */
export const pairOf = (row: RulesRow): RulesetPair => ({
  code: String(row['ruleset_code'] ?? ''),
  version: String(row['ruleset_version'] ?? ''),
});

/** The rulesets a Tournament pinned to `pinned` may pick: its pin is always one of them. */
export function useRulesetOptions(rulesets: Ruleset[], pinned: RulesetPair) {
  const { t } = useI18n();
  const options = withPinnedVersion(rulesets, pinned, (code, version) =>
    t('organizer.tournaments.settings.rulesetEarlierEndRules', { code, version }),
  );
  const labelOf = (pair: RulesetPair) =>
    options.find((r) => pairKey(r) === pairKey(pair))?.label ?? pair.code;
  return { options, labelOf };
}

export function RulesetSelect({
  options,
  value,
  onChange,
  disabled = false,
  help,
}: {
  options: Ruleset[];
  value: RulesetPair;
  onChange: (pair: RulesetPair) => void;
  disabled?: boolean;
  help?: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-foreground-secondary">
        {t('organizer.tournaments.settings.ruleset')}
      </label>
      <select
        id={id}
        value={pairKey(value)}
        onChange={(e) => {
          const [code, version] = e.target.value.split(':');
          onChange({ code: code!, version: version! });
        }}
        disabled={disabled}
        className="w-full rounded-md border border-border px-3 py-2 text-sm"
      >
        {options.map((r) => (
          <option key={pairKey(r)} value={pairKey(r)}>
            {r.label}
          </option>
        ))}
      </select>
      {help && <p className="mt-1 text-xs text-muted">{help}</p>}
    </div>
  );
}

/**
 * A move of the pair by the ordinary PATCH (a Tournament that has not started). The lock's coded
 * refusal (`rules_change_needs_audit`, its list empty: the pair moves only through the re-pin) goes
 * to `onNeedsAudit`. Every other refusal is said (an archived Event's too, ruling 234).
 *
 * A move replaces the stored match rules (`ruleset-move-config.ts`), so with edits not saved it
 * asks first, and `onMoved` has the screen read the rules again. The race handled: an edit typed
 * while the move is out is dropped by that read, whose form is the server's answer under the new
 * pair. `onMoving` has the screen close its fields and its save meanwhile: a save sent beside the
 * move would write the dropped edits onto the new ruleset.
 */
export function useRulesetMove({
  tournamentId,
  dirty,
  onMoving,
  onMoved,
  onNeedsAudit,
}: {
  tournamentId: string;
  /** The screen holds edits not saved. */
  dirty: boolean;
  onMoving: (moving: boolean) => void;
  onMoved: () => void;
  onNeedsAudit: (to: RulesetPair) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const question = useMoveQuestion();

  async function change(to: RulesetPair) {
    if (dirty && !(await question.ask())) return;
    onMoving(true);
    const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
      method: 'PATCH',
      body: { rulesetCode: to.code, rulesetVersion: to.version },
    });
    onMoving(false);
    if (r.ok) {
      onMoved();
      toast.success(t('admin.orgTournaments.changeRulesetSuccess'));
      return;
    }
    if (needsAuditOf(r)) return onNeedsAudit(to);
    const message = rulesChangeRefusal(r, t) ?? failureMessage(r, t, t('admin.common.saveFailed'));
    if (message) toast.error(message);
  }
  return { change, dialog: question.dialog };
}

/** "Change the ruleset?": the edits not saved on the screen are lost if the organiser goes on. */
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
