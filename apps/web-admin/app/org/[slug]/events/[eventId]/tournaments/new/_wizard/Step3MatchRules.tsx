'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';
import {
  MATCH_RULES_FORM,
  matchRulesPart,
  type MatchRulesForm,
} from '../../_shared/match-rules-form';
import { MatchRulesFields, matchRulesHeld } from '../../_shared/MatchRulesFields';
import { PenaltyPickField } from '../../_shared/PenaltyPickField';
import {
  pairOf,
  RulesetSelect,
  useRulesetMove,
  useRulesetOptions,
  type RulesetPair,
} from '../../_shared/ruleset-move';
import { RulesFormState } from '../../_shared/RulesFormState';
import { useEffectiveRules, type RulesForm, type RulesRow } from '../../_shared/useEffectiveRules';
import { useDirtyReport } from '../../_shared/useSavedSnapshot';
import { useRulesetChoices, type Ruleset } from '../../_shared/useRulesetChoices';
import { RulesChangeElsewhere } from './RulesChangeElsewhere';
import { StepNav, StepTitle } from './StepNav';

/**
 * Step 3, how a bout is fought: the fields of the settings Match rules tab. The ruleset is first and
 * applies at once (decision 20): its match rules are what the fields below it show. The last button
 * sends what the organiser changed below, with the step (rulings 43, 46), then finishes.
 *
 * The forfeit rules are the settings' alone: the step neither shows nor sends them.
 */
export function Step3MatchRules({
  tournamentId,
  onBack,
  onFinish,
  readOnly,
  onDirtyChange,
}: {
  tournamentId: string;
  onBack: () => void;
  /** Resolves once the finish (and its publish) has answered: the button stays closed till then. */
  onFinish: (publish: boolean) => Promise<void>;
  readOnly: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useI18n();
  const [dirty, setDirty] = useState(false);
  useDirtyReport(dirty, onDirtyChange);
  const rules = useEffectiveRules(tournamentId, MATCH_RULES_FORM, setDirty);
  const { publish, setPublish, finishing, finish } = useFinish(rules.save, onFinish);

  return (
    <div className="space-y-4">
      <StepTitle>{t('organizer.tournaments.settings.tabs.matchRules')}</StepTitle>
      {/* With rules that cannot be read, the ruleset alone: a move to another one repairs them. */}
      {rules.row && <StepFields {...{ tournamentId, rules, dirty, readOnly }} row={rules.row} />}
      {!rules.form && (
        <RulesFormState
          status={rules.status}
          onRetry={rules.reload}
          failed={rules.row ? t('admin.orgTournaments.rulesUnreadable') : undefined}
        />
      )}
      {rules.needsAudit && <RulesChangeElsewhere tournamentId={tournamentId} />}
      <StepNav
        onBack={onBack}
        onNext={() => void finish()}
        nextLabel={t('organizer.tournaments.wizard.finish')}
        busy={finishing || rules.saving}
        held={matchRulesHeld(matchRulesPart(rules))}
        readOnly={readOnly}
      >
        <PublishBox checked={publish} onChange={setPublish} disabled={readOnly} />
      </StepNav>
    </div>
  );
}

/** The step saved, then the wizard's finish, published or not. */
function useFinish(
  save: RulesForm<MatchRulesForm>['save'],
  onFinish: (publish: boolean) => Promise<void>,
) {
  const [publish, setPublish] = useState(false);
  const [finishing, setFinishing] = useState(false);
  async function finish() {
    // Recorded, not inferred: the step is sent with whatever changed, alone when nothing did.
    if ((await save({ wizardStep: 3 })) !== 'saved') return;
    setFinishing(true);
    await onFinish(publish);
    setFinishing(false);
  }
  return { publish, setPublish, finishing, finish };
}

function PublishBox({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  return (
    <label className="flex items-center gap-2 text-xs text-foreground-secondary">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
      />
      {t('organizer.tournaments.wizard.publishOnFinish')}
    </label>
  );
}

/** The ruleset, the penalty list and the match rules, closed while a ruleset move is out. */
function StepFields({
  tournamentId,
  rules,
  row,
  dirty,
  readOnly,
}: {
  tournamentId: string;
  rules: RulesForm<MatchRulesForm>;
  row: RulesRow;
  dirty: boolean;
  readOnly: boolean;
}) {
  const { slug, eventId } = useParams<{ slug: string; eventId: string }>();
  const { rulesets, penaltyRulesets } = useRulesetChoices(slug, eventId);
  const [elsewhere, setElsewhere] = useState(false);
  const move = useRulesetMove({
    tournamentId,
    dirty,
    onMoved: rules.reload,
    onNeedsAudit: () => setElsewhere(true),
  });
  const { form, setForm } = rules;
  return (
    <fieldset disabled={move.moving} className="space-y-4">
      <RulesetAtOnce
        row={row}
        rulesets={rulesets}
        onPick={(to) => void move.change(to)}
        disabled={readOnly}
      />
      {elsewhere && <RulesChangeElsewhere tournamentId={tournamentId} />}
      {form && (
        <PenaltyPickField
          value={form.penaltyRulesetId ?? ''}
          options={penaltyRulesets}
          onChange={(id) => setForm({ ...form, penaltyRulesetId: id || null })}
        />
      )}
      <MatchRulesFields rules={matchRulesPart(rules)} tournamentId={tournamentId} />
      {move.dialog}
    </fieldset>
  );
}

/** The ruleset, shown as the Tournament holds it: a pick moves it, a "Keep editing" leaves it. */
function RulesetAtOnce({
  row,
  rulesets,
  onPick,
  disabled,
}: {
  row: RulesRow;
  rulesets: Ruleset[];
  onPick: (to: RulesetPair) => void;
  /** The Event is archived: a pick is a save at once, and the server refuses it. */
  disabled: boolean;
}) {
  const { t } = useI18n();
  const pinned = pairOf(row);
  const { options } = useRulesetOptions(rulesets, pinned);
  return (
    <RulesetSelect
      options={options}
      value={pinned}
      onChange={onPick}
      disabled={disabled}
      help={t('organizer.tournaments.wizard.rulesetAtOnce')}
    />
  );
}
