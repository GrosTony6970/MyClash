'use client';

import { useState } from 'react';
import {
  DEFAULT_TARGETS,
  type FormulaConfig,
  type FormulaConstants,
  type FormulaNode,
  type RankingRule,
  type RulesetMetadata,
  type FormulaDoublePenalty,
  type Target,
  type Tiebreaker,
} from '@myclash/rulesets';
import { HelpTooltip } from '@myclash/ui';
import { scoreText } from '@myclash/types/score-decimals';
import { useI18n } from '@myclash/next-i18n/client';
import { rulesetHelp } from './rulesetHelp';
import { rankingKeyLabel } from './ranking-key-label';
import { RulesetPreviewPanel } from './RulesetPreviewPanel';
import { FormulaEditor } from './FormulaEditor';
import { TargetsEditor } from './TargetsEditor';
import { ClubDoublePenaltyEditor, DoublePenaltyEditor } from './DoublePenaltyEditor';
import {
  AfterblowGrammarEditor,
  DEFAULT_AFTERBLOW_GRAMMAR,
  type AfterblowGrammar,
} from './AfterblowGrammarEditor';
import { TiebreakersEditor } from './TiebreakersEditor';
import { EDITOR_SECTIONS, rulesetEditorKind } from './ruleset-kind';
import { CheckField, NumberField, SectionAffordance } from './RulesetFormFields';
import { RulesetMatchFormatBox } from './RulesetMatchFormatBox';
import {
  acceptsWinBonus,
  dialDiffers,
  engineDial,
  NO_DOUBLE_PENALTY,
  shownDial,
  storedOwn,
  withDial,
  withoutDial,
  withoutPoolDraws,
  type OwnCoded,
  type OwnMatchFormat,
} from './ruleset-own-values';

export interface RulesetFormValue {
  name: string;
  description: string;
  version: string;
  scoreFormula: FormulaNode | null;
  constants: FormulaConstants;
  tiebreakers: Tiebreaker[];
  /** The ruleset's own match format, as stored: a field it lacks follows the engine. */
  ownMatchFormat: OwnMatchFormat;
  /** A TF v1 ruleset's own win bonus and double penalty. Ignored for a formula ruleset. */
  ownCoded: OwnCoded;
  /** A formula ruleset's own double penalty. */
  doublePenaltyFormula: FormulaDoublePenalty | null;
  /** Whether a Pool bout can end in a draw. Asked of a formula ruleset only: a built-in's is its code. */
  hasPoolDraws: boolean;
  /** Named targets — the grammar half of the ruleset, authorable for every
   *  ruleset but Points cap (its single hit is code). For TF_v1, when the list
   *  changed, the caller also mirrors the
   *  first two into tf_config.targetValues (`codedRulesetTfConfig`). */
  targets: Target[];
  /** Whether the ruleset uses afterblow and how a retaliation is valued. */
  afterblow: AfterblowGrammar;
}

/** What a Save hands the page: the match format is the ruleset's own values, null for none. */
export type RulesetSubmitValue = {
  name: string;
  description: string;
  version: string;
} & FormulaConfig & {
    matchFormatDefaults: OwnMatchFormat | null;
    doublePenaltyFormula: FormulaDoublePenalty | null;
    hasPoolDraws: boolean;
    targets: Target[];
    /** Set for a TF v1 ruleset only. */
    ownCoded?: OwnCoded;
  } & AfterblowGrammar;

interface Props {
  initial: RulesetFormValue;
  disabled?: boolean;
  busy?: boolean;
  /** When set, a live server-side score preview replaces the constants-only
   *  chip (the formula evaluator stays out of the admin bundle). */
  validateUrl?: string;
  submitLabel: string;
  /** Ruleset code — with `baseCode`, it picks the editor (`rulesetEditorKind`):
   * for 'TF_v1' the form renders the TF v1 internals section and the onSubmit
   * payload carries `ownCoded`; 'Generic_PointsCap' opens the Points-cap editor. */
  code?: string;
  /** Set on a coded fork ("Customise this format"): the built-in coded engine
   *  it reuses. When it (or `code`) is 'TF_v1' the form renders the coded
   *  internals instead of the formula editor — so an editable fork opens in the
   *  right editor, not an empty formula. */
  baseCode?: string | null;
  /** Override for the TF v1 internals section title. The default carries
   *  a "(SUPER-ADMIN)" suffix; the org read-only view passes a neutral
   *  title instead. */
  tfInternalsTitle?: string;
  /** Optional read-only metadata for is_system rulesets — sourced from the
   *  coded ruleset registry via the API. When provided, a System ruleset
   *  details panel renders above the form and the TiebreakersEditor's
   *  "no tie-breakers" fallback is replaced by a read-only list. */
  systemMetadata?: RulesetMetadata;
  systemRankingChain?: RankingRule[];
  onSubmit: (config: RulesetSubmitValue) => void;
  onCancel?: () => void;
}

export function RulesetForm({
  initial,
  disabled,
  busy,
  validateUrl,
  submitLabel,
  code,
  baseCode,
  tfInternalsTitle,
  systemMetadata,
  systemRankingChain,
  onSubmit,
  onCancel,
}: Props) {
  const { t } = useI18n();
  const sections = EDITOR_SECTIONS[rulesetEditorKind(code, baseCode)];
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [version, setVersion] = useState(initial.version);
  const [scoreFormula, setScoreFormula] = useState<FormulaNode | null>(initial.scoreFormula);
  const [formulaError, setFormulaError] = useState<string | null>(null);
  const [constants, setConstants] = useState<FormulaConstants>(initial.constants);
  const [tiebreakers, setTiebreakers] = useState<Tiebreaker[]>(initial.tiebreakers);
  const [ownMatchFormat, setOwnMatchFormat] = useState<OwnMatchFormat>(initial.ownMatchFormat);
  const [doublePenaltyFormula, setDoublePenaltyFormula] = useState<FormulaDoublePenalty | null>(
    initial.doublePenaltyFormula,
  );
  const [hasPoolDraws, setHasPoolDraws] = useState(initial.hasPoolDraws);
  const [ownCoded, setOwnCoded] = useState<OwnCoded>(initial.ownCoded);
  // The fields whose typed value cannot be saved (an empty box, a value the engine refuses).
  const [invalidFields, setInvalidFields] = useState<Record<string, boolean>>({});
  const validity = (key: string) => (valid: boolean) =>
    setInvalidFields((fields) => ({ ...fields, [key]: !valid }));
  const [targets, setTargets] = useState<Target[]>(
    initial.targets.length > 0 ? initial.targets : [...DEFAULT_TARGETS],
  );
  const [afterblow, setAfterblow] = useState<AfterblowGrammar>(
    initial.afterblow ?? DEFAULT_AFTERBLOW_GRAMMAR,
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  function setConstant(key: keyof FormulaConstants, value: string) {
    const n = Number(value);
    if (!Number.isFinite(n)) return;
    setConstants((c) => ({ ...c, [key]: n }));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (disabled) return;
    if (!name.trim()) {
      setValidationError(t('admin.rulesets.nameRequired'));
      return;
    }
    // A coded engine has no editable score-formula AST (the scoring algorithm is
    // in code, not data). Skip the formula validity check for that path.
    if (sections.formula && !scoreFormula) {
      setValidationError(formulaError ?? t('admin.rulesets.formulaInvalid'));
      return;
    }
    if (Object.values(invalidFields).some(Boolean)) {
      setValidationError(t('admin.rulesets.fieldInvalid'));
      return;
    }
    setValidationError(null);
    onSubmit({
      name: name.trim(),
      description: description.trim(),
      version: version.trim() || '1.0.0',
      // For TF v1 the score formula is a code-level constant; the parent row
      // stores an empty placeholder. Pass it through unchanged so the API
      // doesn't choke on the validation pipeline.
      scoreFormula: (scoreFormula ?? ({} as FormulaNode)) as FormulaNode,
      constants,
      tiebreakers,
      matchFormatDefaults: storedOwn(
        hasPoolDraws ? ownMatchFormat : withoutPoolDraws(ownMatchFormat),
      ),
      doublePenaltyFormula,
      hasPoolDraws,
      targets,
      // AfterblowGrammar's keys are exactly the API's grammar fields, so a
      // flat spread lands them where grammarColumns() reads them.
      ...afterblow,
      ...(sections.dials ? { ownCoded } : {}),
    });
  }

  const showSystemPanel = !!systemMetadata || (systemRankingChain && systemRankingChain.length > 0);

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {validationError && (
        <div className="rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {validationError}
        </div>
      )}

      {showSystemPanel && (
        <SystemRulesetPanel
          metadata={systemMetadata ?? {}}
          rankingChain={systemRankingChain ?? []}
        />
      )}

      <div className="rounded-md border border-border bg-surface p-5 shadow-sm">
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm font-semibold text-foreground-secondary">
            {t('admin.rulesets.nameLabel')}
            <input
              required
              minLength={2}
              maxLength={100}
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
              disabled={disabled}
              placeholder="1.0.0"
              className="mt-1 w-full rounded-md border border-border px-3 py-2 font-mono text-sm disabled:bg-background"
            />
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
      </div>

      {sections.dials && (
        <div className="rounded-md border border-purple-200 bg-purple-50/40 p-5 shadow-sm">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-purple-700">
            {tfInternalsTitle ?? t('admin.rulesets.tfV1InternalsTitle')}
          </h3>
          <p className="mb-3 text-xs text-foreground-secondary">
            {t('admin.rulesets.tfV1InternalsHelp')}
          </p>
          {/* Deep/shallow are no longer edited here — they moved to the Targets
              editor below, which is authorable for every ruleset. winBonus
              stays, as a ranking (not grammar) input. */}
          <div className="grid gap-3 md:grid-cols-3">
            <NumberField
              label={t('admin.rulesets.tfV1WinBonus')}
              value={shownDial(ownCoded, 'winBonus')}
              accepts={acceptsWinBonus}
              onChange={(n) => n !== null && setOwnCoded(withDial(ownCoded, 'winBonus', n))}
              onValidity={validity('winBonus')}
              modified={dialDiffers(ownCoded, 'winBonus')}
              engineLabel={String(engineDial('winBonus'))}
              onReset={() => setOwnCoded(withoutDial(ownCoded, 'winBonus'))}
              disabled={disabled}
              min={0}
              max={20}
            />
          </div>
        </div>
      )}

      <div className="rounded-md border border-border bg-surface p-5 shadow-sm">
        <h3 className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
          {t('admin.rulesets.targetsTitle')}
          <HelpTooltip text={rulesetHelp('targets', t)} />
        </h3>
        <p className="mb-3 text-xs text-muted">{t('admin.rulesets.targetsHelp')}</p>
        <TargetsEditor
          value={targets}
          onChange={setTargets}
          disabled={disabled || !sections.targets}
        />
      </div>

      <div className="rounded-md border border-border bg-surface p-5 shadow-sm">
        <h3 className="mb-1 flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
          {t('admin.rulesets.afterblowTitle')}
          <HelpTooltip text={rulesetHelp('afterblow', t)} />
        </h3>
        <p className="mb-3 text-xs text-muted">{t('admin.rulesets.afterblowHelp')}</p>
        <AfterblowGrammarEditor
          value={afterblow}
          onChange={setAfterblow}
          // A coded engine's afterblow (TF_v1's is the federation's) is defined in
          // code — shown here read-only rather than as an editable no-op.
          disabled={disabled || !sections.afterblow}
        />
      </div>

      {sections.formula && (
        <div className="rounded-md border border-border bg-surface p-5 shadow-sm">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
            {t('admin.rulesets.constantsTitle')}
          </h3>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {(['pointsPerVictory', 'pointsPerTie', 'pointsPerLoss', 'doublePenalty'] as const).map(
              (key) => (
                <label key={key} className="block text-xs font-semibold text-foreground-secondary">
                  {t(`admin.rulesets.variables.${key}`)}
                  <input
                    type="number"
                    step="0.01"
                    value={constants[key]}
                    onChange={(e) => setConstant(key, e.target.value)}
                    disabled={disabled}
                    className="mt-1 w-full rounded-md border border-border px-3 py-2 font-mono text-sm disabled:bg-background"
                  />
                </label>
              ),
            )}
          </div>
          {validateUrl ? (
            <RulesetPreviewPanel
              validateUrl={validateUrl}
              scoreFormula={scoreFormula}
              constants={constants}
              tiebreakers={tiebreakers}
              doublePenaltyFormula={doublePenaltyFormula}
              targets={targets}
            />
          ) : (
            <ScorePreviewChip constants={constants} />
          )}
        </div>
      )}

      {sections.dials && (
        <DoublePenaltyEditor
          value={shownDial(ownCoded, 'doublePenaltyFormula')}
          // The TF v1 engine has no "none": no penalty is its '0' formula (ruling 138).
          onChange={(next) =>
            setOwnCoded(withDial(ownCoded, 'doublePenaltyFormula', next ?? NO_DOUBLE_PENALTY))
          }
          disabled={disabled}
          affordance={
            <SectionAffordance
              modified={dialDiffers(ownCoded, 'doublePenaltyFormula')}
              engineLabel={String(engineDial('doublePenaltyFormula'))}
              onReset={() => setOwnCoded(withoutDial(ownCoded, 'doublePenaltyFormula'))}
              disabled={disabled}
            />
          }
        />
      )}
      {sections.formula && (
        <ClubDoublePenaltyEditor
          value={doublePenaltyFormula}
          onChange={setDoublePenaltyFormula}
          disabled={disabled}
        />
      )}

      <RulesetMatchFormatBox
        own={ownMatchFormat}
        loaded={initial.ownMatchFormat}
        onChange={setOwnMatchFormat}
        onValidity={(leaf, valid) => validity(leaf)(valid)}
        hasMaxDoubles={sections.maxDoubles}
        hasVenues={sections.venues}
        disabled={disabled}
      />
      {sections.formula && (
        <div className="rounded-md border border-border bg-surface p-5 shadow-sm">
          <CheckField
            label={t('admin.rulesets.poolDraws')}
            hint={t('admin.rulesets.poolDrawsHelp')}
            checked={hasPoolDraws}
            onChange={setHasPoolDraws}
            disabled={disabled}
          />
        </div>
      )}

      {sections.formula && (
        <div>
          <h3 className="mb-2 flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
            {t('admin.rulesets.formulaTitle')}
            <HelpTooltip text={rulesetHelp('formula', t)} />
          </h3>
          <p className="mb-2 text-xs text-muted">{t('admin.rulesets.formulaHelp')}</p>
          <FormulaEditor
            value={scoreFormula}
            onChange={(ast, err) => {
              setScoreFormula(ast);
              setFormulaError(err);
            }}
            disabled={disabled}
          />
        </div>
      )}

      {sections.formula && (
        <div>
          <h3 className="mb-2 flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
            {t('admin.rulesets.tiebreakersTitle')}
            <HelpTooltip text={rulesetHelp('tiebreakers', t)} />
          </h3>
          <p className="mb-2 text-xs text-muted">{t('admin.rulesets.tiebreakersHelp')}</p>
          <TiebreakersEditor
            value={tiebreakers}
            onChange={setTiebreakers}
            disabled={disabled}
            systemFallback={systemRankingChain}
          />
        </div>
      )}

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

// ── System ruleset details panel ─────────────────────────────────────────────

function SystemRulesetPanel({
  metadata,
  rankingChain,
}: {
  metadata: RulesetMetadata;
  rankingChain: RankingRule[];
}) {
  const { t } = useI18n();

  function formatDirection(direction: 'asc' | 'desc'): string {
    return direction === 'desc'
      ? t('admin.rulesets.systemPanelDirectionHighest')
      : t('admin.rulesets.systemPanelDirectionLowest');
  }

  function formatYesNo(value: boolean | null | undefined): string {
    if (value === true) return t('admin.rulesets.systemPanelTrue');
    if (value === false) return t('admin.rulesets.systemPanelFalse');
    return '—';
  }

  function formatNumber(value: number | null | undefined): string {
    return value === null || value === undefined ? '—' : String(value);
  }

  function formatString(value: string | null | undefined): string {
    return value === null || value === undefined || value === '' ? '—' : value;
  }

  return (
    <div className="rounded-md border border-border bg-background p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground-secondary">
          {t('admin.rulesets.systemPanelTitle')}
        </h3>
        <span className="rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">
          {t('admin.rulesets.systemPanelReadOnlyBadge')}
        </span>
      </div>

      {metadata.scoreFormula && (
        <div className="mb-3 rounded-md border border-border bg-surface px-3 py-2">
          <dt className="text-xs font-semibold uppercase tracking-wider text-muted">
            {t('admin.rulesets.systemPanelScoreFormula')}
          </dt>
          <dd className="mt-1 font-mono text-sm text-foreground">{metadata.scoreFormula}</dd>
        </div>
      )}

      <dl className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        <MetadataField
          label={t('admin.rulesets.systemPanelHasAfterblow')}
          value={formatYesNo(metadata.hasAfterblow)}
        />
        <MetadataField
          label={t('admin.rulesets.systemPanelWinBonus')}
          value={formatNumber(metadata.winBonus)}
        />
        <MetadataField
          label={t('admin.rulesets.systemPanelDeepTarget')}
          value={formatNumber(metadata.deepTargetDefault)}
        />
        <MetadataField
          label={t('admin.rulesets.systemPanelShallowTarget')}
          value={formatNumber(metadata.shallowTargetDefault)}
        />
        <MetadataField
          label={t('admin.rulesets.systemPanelDoublePenalty')}
          value={formatString(metadata.doublePenaltyFormula)}
        />
      </dl>

      {rankingChain.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-foreground-secondary">
            {t('admin.rulesets.systemPanelTiebreakers')}
          </p>
          <ol className="space-y-1 text-sm text-foreground">
            {rankingChain.map((rule, idx) => (
              <li
                key={`${rule.key}-${idx}`}
                className="flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-2"
              >
                <span className="w-6 font-mono text-xs text-muted">{idx + 1}.</span>
                <span className="font-medium">{rankingKeyLabel(rule.key, t)}</span>
                <span className="ml-auto rounded bg-background px-2 py-0.5 text-[11px] font-medium text-foreground-secondary">
                  {formatDirection(rule.direction)}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function MetadataField({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2">
      <dt className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</dt>
      <dd className="mt-1 font-mono text-sm text-foreground">{value}</dd>
    </div>
  );
}

// ── Score preview chip ───────────────────────────────────────────────────────
// Quick "what would a hypothetical fighter score" reference using the standard
// points-per-result + doublePenalty constants. Doesn't try to evaluate the
// full custom AST (that would require carrying the formula evaluator into the
// admin bundle); the chip stays useful by showing the most common shape:
//   3 wins, 1 tie, 1 loss, 1 double-hit
// score = 3 * pPV + 1 * pPT + 1 * pPL - 1 * doublePenalty
function ScorePreviewChip({ constants }: { constants: FormulaConstants }) {
  const { t } = useI18n();
  const wins = 3;
  const ties = 1;
  const losses = 1;
  const doubles = 1;
  const score =
    wins * constants.pointsPerVictory +
    ties * constants.pointsPerTie +
    losses * constants.pointsPerLoss -
    doubles * constants.doublePenalty;
  return (
    <div className="mt-3 inline-flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground-secondary">
      <span className="text-xs font-semibold uppercase tracking-wider text-muted">
        {t('admin.srcComponents.previewLabel')}
      </span>
      <span>
        {t('admin.srcComponents.previewFormula', { wins, ties, losses, doubles })}{' '}
        <span className="font-mono font-semibold text-foreground">{scoreText(score)}</span>{' '}
        {t('admin.srcComponents.previewPts')}
      </span>
    </div>
  );
}
