'use client';

import { useMemo, useState, type ComponentProps } from 'react';
import { useParams } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';
import type { ForfeitPatch } from '@myclash/types/forfeit-rules';
import { CollapsibleSection } from '@myclash/ui';
import { kindOfRow } from '../../../_shared/entrant-kind';
import {
  MATCH_RULES_FORM,
  matchRulesPart,
  storedForfeitOf,
  type MatchRulesForm,
} from '../../../_shared/match-rules-form';
import { MatchRulesFields, matchRulesHeld } from '../../../_shared/MatchRulesFields';
import { PenaltyPickField } from '../../../_shared/PenaltyPickField';
import { RulesetsUnread } from '../../../_shared/RulesetsUnread';
import { RulesFormState } from '../../../_shared/RulesFormState';
import { TournamentForfeitRules } from '../../../_shared/TournamentForfeitRules';
import type { RulesForm, RulesRow } from '../../../_shared/useEffectiveRules';
import { useForfeitRules } from '../../../_shared/useForfeitRules';
import { useDirtyReport } from '../../../_shared/useSavedSnapshot';
import { RulesetPick } from './RulesetPick';
import { useRulesetChoices } from '../../../_shared/useRulesetChoices';
import { useTabRules } from './useTabRules';
import type { TabProps } from './tab-props';

/**
 * The Match rules tab (wizard plan, D18): the ruleset, the penalty ruleset, the forfeit rules and
 * the match format in force (`effectiveRules`, rulings 43, 46), with ONE Save of only what the
 * organiser changed and one audit dialog. The ruleset moves by its own button (`RulesetPick`):
 * the move replaces the match rules, so the tab reads them again after it.
 */
export function MatchRulesTab({ tournamentId, readOnly, readOnlyWhy, ...props }: TabProps) {
  const { t } = useI18n();
  // The page asks before a tab switch while the form holds an edit or a ruleset is picked and
  // not applied: two reports, one answer.
  const [formDirty, setFormDirty] = useState(false);
  const [pickPending, setPickPending] = useState(false);
  const [moving, setMoving] = useState(false);
  useDirtyReport(formDirty || pickPending, props.onDirtyChange);
  const rules = useTabRules(tournamentId, MATCH_RULES_FORM, {
    onDirtyChange: setFormDirty,
    onRulesSaved: props.onRulesSaved,
  });
  return (
    <div className="space-y-4">
      <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
        {t('organizer.tournaments.settings.tabs.matchRules')}
      </h2>
      <p className="text-xs text-muted">{t('admin.orgTournaments.matchFormatHint')}</p>
      {/* With rules that cannot be read, the ruleset alone: a move to another one repairs them. */}
      <RulesPins
        tournamentId={tournamentId}
        rules={rules}
        readOnly={readOnly}
        dirty={formDirty}
        moving={moving}
        onMoving={setMoving}
        onPendingChange={setPickPending}
        onMoved={() => {
          rules.reload();
          props.onRulesSaved?.();
        }}
      />
      {rules.form ? (
        <FieldsAndSave {...{ tournamentId, rules, readOnly, readOnlyWhy, moving }} />
      ) : (
        <RulesFormState
          status={rules.status}
          onRetry={rules.reload}
          failed={rules.row ? t('admin.orgTournaments.rulesUnreadable') : undefined}
        />
      )}
    </div>
  );
}

/**
 * The match rules, the tab's one Save, and the audit a locked change asks for. Closed while a
 * ruleset move is out: it replaces them.
 */
function FieldsAndSave({
  tournamentId,
  rules,
  readOnly,
  readOnlyWhy,
  moving,
}: Pick<TabProps, 'tournamentId' | 'readOnly' | 'readOnlyWhy'> & {
  moving: boolean;
  rules: ReturnType<typeof useTabRules<MatchRulesForm>>;
}) {
  const { t } = useI18n();
  const part = matchRulesPart(rules);
  return (
    <>
      <fieldset disabled={moving} className="min-w-0">
        <MatchRulesFields rules={part} tournamentId={tournamentId} />
      </fieldset>
      <button
        type="button"
        onClick={() => void rules.saveTab()}
        disabled={rules.saving || moving || readOnly || matchRulesHeld(part)}
        title={readOnlyWhy}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
      >
        {rules.saving ? t('common.saving') : t('organizer.tournaments.settings.save')}
      </button>
      {rules.auditDialog}
    </>
  );
}

/**
 * What the Tournament is pinned to, above its match rules: the ruleset (its own button), the
 * penalty ruleset and the forfeit rules laid over it (in the tab's one Save).
 */
function RulesPins({
  tournamentId,
  rules,
  readOnly,
  moving,
  ...pick
}: {
  tournamentId: string;
  rules: RulesForm<MatchRulesForm>;
  readOnly: boolean;
  moving: boolean;
} & Pick<
  ComponentProps<typeof RulesetPick>,
  'dirty' | 'onMoving' | 'onPendingChange' | 'onMoved'
>) {
  const { slug, eventId } = useParams<{ slug: string; eventId: string }>();
  const choices = useRulesetChoices(slug, eventId);
  const { rulesets, penaltyRulesets } = choices;
  const { form, row, setForm } = rules;
  if (!row) return null;
  return (
    <fieldset disabled={moving} className="min-w-0 space-y-4">
      <RulesetsUnread choices={choices} />
      <RulesetPick
        {...{ tournamentId, row, rulesets, readOnly, ...pick }}
        busy={moving || rules.saving}
      />
      {form && (
        <PenaltyPickField
          value={form.penaltyRulesetId ?? ''}
          options={penaltyRulesets}
          onChange={(id) => setForm({ ...form, penaltyRulesetId: id || null })}
        />
      )}
      {/* A team Tournament takes no forfeit rules (ruling 972): hidden, and not sent. */}
      {form && kindOfRow(row).kind === 'individual' && (
        <ForfeitFold
          eventId={eventId}
          tournamentId={tournamentId}
          row={row}
          pick={form.penaltyRulesetId ?? ''}
          value={form.forfeitRules}
          onChange={(forfeitRules) => setForm({ ...form, forfeitRules })}
          disabled={readOnly}
        />
      )}
    </fieldset>
  );
}

/**
 * The forfeit rules, folded (wizard plan, "My calls"): open by itself when the row stores changes.
 * Laid over the penalty ruleset picked on screen; the row as last read or saved is what a Reset
 * goes back to, and each new row (a save's answer) reads the rules again.
 */
function ForfeitFold({
  eventId,
  tournamentId,
  row,
  pick,
  value,
  onChange,
  disabled,
}: {
  eventId: string;
  tournamentId: string;
  row: RulesRow;
  pick: string;
  value: ForfeitPatch | null;
  onChange: (next: ForfeitPatch | null) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const stored = useMemo(() => storedForfeitOf(row), [row]);
  const [open, setOpen] = useState(() => stored.forfeit !== null);
  const shown = useForfeitRules(eventId, tournamentId, pick, stored);
  return (
    <CollapsibleSection
      open={open}
      onToggle={() => setOpen((was) => !was)}
      header={
        <span className="text-sm font-semibold text-foreground">
          {t('organizer.tournaments.settings.forfeitFold')}
        </span>
      }
      bodyClassName="mt-3"
    >
      <TournamentForfeitRules
        shown={shown}
        saved={stored.forfeit}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
    </CollapsibleSection>
  );
}
