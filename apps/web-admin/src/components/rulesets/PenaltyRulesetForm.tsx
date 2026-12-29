'use client';

import { useState } from 'react';
import { HelpTooltip } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { rulesetHelp } from './rulesetHelp';
import { PenaltyEntriesEditor, type PenaltyEntryDraft } from './PenaltyEntriesEditor';
import { BlackCardScoreField, ForfeitRulesFields } from './ForfeitRulesFields';
import { CLUB_START_FORFEIT_RULES, type ForfeitRules } from '@myclash/types/forfeit-rules';

export type AccumulationScope = 'match' | 'phase' | 'tournament';
export type BlackCardForfeitScope = 'match' | 'tournament' | 'none';

export interface PenaltyRulesetFormValue {
  name: string;
  description: string;
  code: string;
  version: string;
  accumulationScope: AccumulationScope;
  publicVisibility: boolean;
  entries: PenaltyEntryDraft[];
  /** Score delta applied per card (default 0 / -1 / 0). */
  yellowCardPoints: number;
  redCardPoints: number;
  blackCardPoints: number;
  /** Scope of the forfeit triggered by 1st / 2nd+ black card. */
  firstBlackCardForfeit: BlackCardForfeitScope;
  secondBlackCardForfeit: BlackCardForfeitScope;
  /** What a forfeit does (rulings 63-76). A copy keeps its source's (ruling 75). */
  forfeitRules: ForfeitRules;
  /** The names of the groups, by group number; the pad shows them. */
  groupNames: Record<string, string>;
}

export const DEFAULT_PENALTY_RULESET_FORM_VALUES = {
  yellowCardPoints: 0,
  redCardPoints: -1,
  blackCardPoints: 0,
  firstBlackCardForfeit: 'match' as BlackCardForfeitScope,
  secondBlackCardForfeit: 'tournament' as BlackCardForfeitScope,
  // A brand-new club ruleset's: "disqualify after" is off (ruling 67).
  forfeitRules: CLUB_START_FORFEIT_RULES,
  groupNames: {} as Record<string, string>,
} as const;

interface Props {
  initial: PenaltyRulesetFormValue;
  /** Renders the whole form read-only — every input, the submit button and the
   *  submit handler itself. Set on the edit page when the ruleset is archived:
   *  it stays inspectable (tournaments still score by it) but the API refuses
   *  to PATCH it, so an editable form would only lead to a 403. */
  disabled?: boolean;
  /** True when editing — code + version become read-only since they're part
   *  of the UNIQUE(code,version,owner) constraint and shouldn't migrate. */
  codeLocked?: boolean;
  busy?: boolean;
  submitLabel: string;
  onSubmit: (value: PenaltyRulesetFormValue) => void;
  onCancel?: () => void;
}

const SCOPE_OPTIONS: AccumulationScope[] = ['match', 'phase', 'tournament'];
const FORFEIT_SCOPE_OPTIONS: BlackCardForfeitScope[] = ['match', 'tournament', 'none'];

export function PenaltyRulesetForm({
  initial,
  disabled,
  codeLocked,
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: Props) {
  const { t } = useI18n();
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [code, setCode] = useState(initial.code);
  const [version, setVersion] = useState(initial.version);
  const [accumulationScope, setAccumulationScope] = useState<AccumulationScope>(
    initial.accumulationScope,
  );
  const [publicVisibility, setPublicVisibility] = useState(initial.publicVisibility);
  const [entries, setEntries] = useState<PenaltyEntryDraft[]>(initial.entries);
  const [yellowCardPoints, setYellowCardPoints] = useState<number>(initial.yellowCardPoints);
  const [redCardPoints, setRedCardPoints] = useState<number>(initial.redCardPoints);
  const [blackCardPoints, setBlackCardPoints] = useState<number>(initial.blackCardPoints);
  const [firstBlackCardForfeit, setFirstBlackCardForfeit] = useState<BlackCardForfeitScope>(
    initial.firstBlackCardForfeit,
  );
  const [secondBlackCardForfeit, setSecondBlackCardForfeit] = useState<BlackCardForfeitScope>(
    initial.secondBlackCardForfeit,
  );
  const [forfeitRules, setForfeitRules] = useState<ForfeitRules>(initial.forfeitRules);
  const [groupNames, setGroupNames] = useState(initial.groupNames);
  const [validationError, setValidationError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (disabled) return;
    if (!name.trim()) {
      setValidationError(t('admin.rulesets.nameRequired'));
      return;
    }
    if (!code.trim() || !version.trim()) {
      setValidationError(t('admin.penaltyRulesets.codeVersionRequired'));
      return;
    }
    setValidationError(null);
    onSubmit({
      name: name.trim(),
      description: description.trim(),
      code: code.trim(),
      version: version.trim(),
      accumulationScope,
      publicVisibility,
      entries,
      yellowCardPoints,
      redCardPoints,
      blackCardPoints,
      firstBlackCardForfeit,
      secondBlackCardForfeit,
      forfeitRules,
      // A group with no penalty left is gone, its name with it.
      groupNames: Object.fromEntries(
        Object.entries(groupNames).filter(([group]) =>
          entries.some((entry) => String(entry.groupNumber) === group),
        ),
      ),
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {validationError && (
        <div className="rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {validationError}
        </div>
      )}

      <div className="rounded-md border border-border bg-surface p-5 shadow-sm">
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t('admin.rulesets.nameLabel')}
            <input
              required
              minLength={2}
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={disabled}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm disabled:bg-background"
            />
          </label>
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t('admin.rulesets.versionLabel')}
            <input
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              disabled={disabled || codeLocked}
              placeholder="2026"
              className="mt-1 w-full rounded-md border border-border px-3 py-2 font-mono text-sm disabled:bg-background"
            />
          </label>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t('admin.penaltyRulesets.codeLabel')}
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              disabled={disabled || codeLocked}
              placeholder={t('admin.srcComponents.penaltyCodePlaceholder')}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 font-mono text-sm disabled:bg-background"
            />
          </label>
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t('admin.penaltyRulesets.accumulationLabel')}
            <select
              value={accumulationScope}
              onChange={(e) => setAccumulationScope(e.target.value as AccumulationScope)}
              disabled={disabled}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm disabled:bg-background"
            >
              {SCOPE_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {t(`admin.penaltyRulesets.scope.${s}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="mt-4 block text-sm font-semibold text-foreground-secondary">
          {t('admin.rulesets.descriptionLabel')}
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={disabled}
            maxLength={1000}
            rows={2}
            className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm disabled:bg-background"
          />
        </label>
        <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-foreground-secondary">
          <input
            type="checkbox"
            checked={publicVisibility}
            onChange={(e) => setPublicVisibility(e.target.checked)}
            disabled={disabled}
            className="h-4 w-4 cursor-pointer rounded border-border text-accent focus:ring-2 focus:ring-accent/30"
          />
          {t('admin.penaltyRulesets.publicVisibilityLabel')}
        </label>
      </div>

      <div className="rounded-md border border-border bg-surface p-5 shadow-sm">
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
          {t('admin.penaltyRulesets.cardCostsTitle')}
        </h3>
        <p className="mb-3 text-xs text-muted">{t('admin.penaltyRulesets.cardCostsHelp')}</p>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="block text-xs font-semibold text-foreground-secondary">
            {t('admin.penaltyRulesets.yellowCardPoints')}
            <input
              type="number"
              step={1}
              value={yellowCardPoints}
              onChange={(e) => setYellowCardPoints(Number.parseInt(e.target.value, 10) || 0)}
              disabled={disabled}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 font-mono text-sm disabled:bg-background"
            />
          </label>
          <label className="block text-xs font-semibold text-foreground-secondary">
            {t('admin.penaltyRulesets.redCardPoints')}
            <input
              type="number"
              step={1}
              value={redCardPoints}
              onChange={(e) => setRedCardPoints(Number.parseInt(e.target.value, 10) || 0)}
              disabled={disabled}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 font-mono text-sm disabled:bg-background"
            />
          </label>
          <label className="block text-xs font-semibold text-foreground-secondary">
            {t('admin.penaltyRulesets.blackCardPoints')}
            <input
              type="number"
              step={1}
              value={blackCardPoints}
              onChange={(e) => setBlackCardPoints(Number.parseInt(e.target.value, 10) || 0)}
              disabled={disabled}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 font-mono text-sm disabled:bg-background"
            />
          </label>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <label className="block text-xs font-semibold text-foreground-secondary">
            {t('admin.penaltyRulesets.firstBlackCardForfeit')}
            <select
              value={firstBlackCardForfeit}
              onChange={(e) => setFirstBlackCardForfeit(e.target.value as BlackCardForfeitScope)}
              disabled={disabled}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm disabled:bg-background"
            >
              {FORFEIT_SCOPE_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {t(`admin.penaltyRulesets.forfeitScope.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold text-foreground-secondary">
            {t('admin.penaltyRulesets.secondBlackCardForfeit')}
            <select
              value={secondBlackCardForfeit}
              onChange={(e) => setSecondBlackCardForfeit(e.target.value as BlackCardForfeitScope)}
              disabled={disabled}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm disabled:bg-background"
            >
              {FORFEIT_SCOPE_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {t(`admin.penaltyRulesets.forfeitScope.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <BlackCardScoreField
            value={forfeitRules}
            onChange={setForfeitRules}
            disabled={disabled}
          />
        </div>
      </div>

      <ForfeitRulesFields value={forfeitRules} onChange={setForfeitRules} disabled={disabled} />

      <div>
        <h3 className="mb-2 flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
          {t('admin.penaltyRulesets.entriesTitle')}
          <HelpTooltip text={rulesetHelp('penaltyCosts', t)} />
        </h3>
        <p className="mb-2 text-xs text-muted">{t('admin.penaltyRulesets.entriesHelp')}</p>
        <PenaltyEntriesEditor
          value={entries}
          disabled={disabled}
          onChange={setEntries}
          groupNames={groupNames}
          onGroupNamesChange={setGroupNames}
        />
      </div>

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={disabled || busy}
          className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
        >
          {busy ? t('admin.rulesets.saving') : submitLabel}
        </button>
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-border px-4 py-2 text-sm font-semibold text-foreground-secondary hover:bg-background"
          >
            {t('admin.rulesets.cancel')}
          </button>
        ) : null}
      </div>
    </form>
  );
}
