'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { bestOfOptions } from '@/lib/best-of-options';
import {
  MATCH_FORMAT_FORM,
  MAX_DOUBLE_HIT_OUTCOME_OPTIONS,
  type WizardMatchFormat,
} from '../../_shared/match-format-form';
import { RulesFormState } from '../../_shared/RulesFormState';
import { DuelsFields, teamRulesHeld } from '../../_shared/DuelsFields';
import { survivorHidesCap, TeamSwapFields } from '../../_shared/TeamSwapFields';
import { useEffectiveRules } from '../../_shared/useEffectiveRules';
import { RulesChangeElsewhere } from './RulesChangeElsewhere';
import { LevelAtTimeEditor, levelChainsAreValid } from './LevelAtTimeEditor';

type MatchFormat = WizardMatchFormat;

/**
 * The match format in force (`effectiveRules`), and a Next that sends only what the organiser
 * changed, with the step (operator rulings 43, 46): an untouched Next sends `{ wizardStep: 2 }`.
 */
export function Step2MatchFormat({
  tournamentId,
  onNext,
  onBack,
  readOnly,
}: {
  tournamentId: string;
  onNext: () => void;
  onBack: () => void;
  /** The Event is archived: the server refuses the step's save, so its button is closed. */
  readOnly: boolean;
}) {
  const { t } = useI18n();

  const toast = useToast();
  const rules = useEffectiveRules(tournamentId, MATCH_FORMAT_FORM);
  const { form: data, setForm: setData, saving } = rules;
  const heading = (
    <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
      {t('organizer.tournaments.wizard.matchFormat')}
    </h2>
  );
  if (!data) {
    // The step indicator above stays the way out (Back, or another step).
    return (
      <div className="space-y-4">
        {heading}
        <RulesFormState status={rules.status} onRetry={rules.reload} />
      </div>
    );
  }

  // The ruleset's own answer: afterblow only where it has one, the doubles ceiling unless it says
  // it has none. A control not shown is never changed, so never sent.
  const grammar = rules.row?.['ruleset_grammar'] as
    { hasAfterblow?: boolean; hasMaxDoubles?: boolean; hasVenues?: boolean } | undefined;
  const hasAfterblow = Boolean(grammar?.hasAfterblow);
  const hasMaxDoubles = grammar?.hasMaxDoubles !== false;
  // Only a ruleset that says it has no venues (Points cap) hides the choice: the server forces points there.
  const hasVenues = grammar?.hasVenues !== false;
  // Venues mode counts up from nothing: no point cap, no direction (the server resolves 'normal').
  const venues = hasVenues && data.scoringUnit === 'venues';
  const setVenues = (phase: 'pool' | 'bracket' | 'finals', v: number) =>
    setData({ ...data, venuesPerRound: { ...data.venuesPerRound, [phase]: v } });
  // The best-of read: a select keeps offering it after another pick (a 9 is no standard choice).
  const loaded = rules.rules?.matchFormat.bestOf;
  const unsendable = !levelChainsAreValid(data.levelAtTime) || teamRulesHeld(rules, venues);

  async function saveAndAdvance() {
    // Recorded, not inferred: the step is sent with whatever changed, alone when nothing did.
    if ((await rules.save({ wizardStep: 2 })) !== 'saved') return;
    toast.success(t('organizer.tournaments.settings.saved'));
    window.history.replaceState(null, '', `${window.location.pathname}?id=${tournamentId}&step=3`);
    onNext();
  }

  return (
    <div className="space-y-4">
      {heading}

      {hasVenues && (
        <SelectField
          label={t('organizer.tournaments.settings.scoringUnitLabel')}
          value={data.scoringUnit}
          onChange={(v) => setData({ ...data, scoringUnit: v as MatchFormat['scoringUnit'] })}
          options={[
            { value: 'points', label: t('organizer.tournaments.settings.scoringUnitPoints') },
            { value: 'venues', label: t('organizer.tournaments.settings.scoringUnitVenues') },
          ]}
        />
      )}

      {venues && (
        <>
          <NumberField
            label={t('organizer.tournaments.settings.venuesPerRoundPool')}
            value={data.venuesPerRound.pool}
            onChange={(v) => setVenues('pool', v)}
            min={1}
            max={50}
          />
          <NumberField
            label={t('organizer.tournaments.settings.venuesPerRoundBracket')}
            value={data.venuesPerRound.bracket}
            onChange={(v) => setVenues('bracket', v)}
            min={1}
            max={50}
          />
          <NumberField
            label={t('organizer.tournaments.settings.venuesPerRoundFinals')}
            value={data.venuesPerRound.finals}
            onChange={(v) => setVenues('finals', v)}
            min={1}
            max={50}
          />
          <CheckField
            label={t('organizer.tournaments.settings.stopWhenDecidedLabel')}
            hint={t('organizer.tournaments.settings.stopWhenDecidedHelp')}
            checked={data.stopWhenDecided}
            onChange={(v) => setData({ ...data, stopWhenDecided: v })}
          />
        </>
      )}

      {!venues && !survivorHidesCap(rules, venues) && (
        <NumberField
          label={t('organizer.tournaments.settings.pointCap')}
          hint={t('organizer.tournaments.settings.pointCapHelp')}
          value={data.pointCap}
          onChange={(v) => setData({ ...data, pointCap: v })}
          min={1}
          max={100}
        />
      )}

      <SelectField
        label={t('organizer.tournaments.settings.timerMode')}
        hint={t('organizer.tournaments.settings.timerModeHelp')}
        value={data.timerMode}
        onChange={(v) => setData({ ...data, timerMode: v as 'countdown' | 'countup' })}
        options={[
          { value: 'countdown', label: t('organizer.tournaments.settings.timerCountdown') },
          { value: 'countup', label: t('organizer.tournaments.settings.timerCountup') },
        ]}
      />

      <NumberField
        label={t('organizer.tournaments.settings.timePool')}
        hint={t('organizer.tournaments.settings.timePoolHelp')}
        value={data.timeLimitsSeconds.pool ?? 0}
        onChange={(v) =>
          setData({ ...data, timeLimitsSeconds: { ...data.timeLimitsSeconds, pool: v } })
        }
        min={0}
        max={3600}
        suffix="s"
      />
      <NumberField
        label={t('organizer.tournaments.settings.timeBracket')}
        hint={t('organizer.tournaments.settings.timeBracketHelp')}
        value={data.timeLimitsSeconds.bracket ?? 0}
        onChange={(v) =>
          setData({ ...data, timeLimitsSeconds: { ...data.timeLimitsSeconds, bracket: v } })
        }
        min={0}
        max={3600}
        suffix="s"
      />
      <NumberField
        label={t('organizer.tournaments.settings.timeFinals')}
        hint={t('organizer.tournaments.settings.timeFinalsHelp')}
        value={data.timeLimitsSeconds.finals ?? 0}
        onChange={(v) =>
          setData({ ...data, timeLimitsSeconds: { ...data.timeLimitsSeconds, finals: v } })
        }
        min={0}
        max={3600}
        suffix="s"
      />

      <DuelsFields rules={rules} tournamentId={tournamentId}>
        <SelectField
          label={t('organizer.tournaments.settings.bestOfPool')}
          hint={t('organizer.tournaments.settings.bestOfHelp')}
          value={String(data.bestOf.pool)}
          onChange={(v) => setData({ ...data, bestOf: { ...data.bestOf, pool: Number(v) } })}
          options={bestOfOptions(t, data.bestOf.pool, loaded?.pool)}
        />
        <SelectField
          label={t('organizer.tournaments.settings.bestOfBracket')}
          value={String(data.bestOf.bracket)}
          onChange={(v) => setData({ ...data, bestOf: { ...data.bestOf, bracket: Number(v) } })}
          options={bestOfOptions(t, data.bestOf.bracket, loaded?.bracket)}
        />
        <SelectField
          label={t('organizer.tournaments.settings.bestOfFinals')}
          value={String(data.bestOf.finals)}
          onChange={(v) => setData({ ...data, bestOf: { ...data.bestOf, finals: Number(v) } })}
          options={bestOfOptions(t, data.bestOf.finals, loaded?.finals)}
        />
      </DuelsFields>

      <NumberField
        label={t('organizer.tournaments.settings.softClock')}
        hint={t('organizer.tournaments.settings.softClockHelp')}
        value={data.softClockLimitSeconds}
        onChange={(v) => setData({ ...data, softClockLimitSeconds: v })}
        min={0}
        max={600}
        suffix="s"
      />

      {hasMaxDoubles && (
        <NumberField
          label={t('organizer.tournaments.settings.maxDoubleHits')}
          hint={t('organizer.tournaments.settings.maxDoubleHitsHelp')}
          value={data.maxDoubleHits ?? 0}
          onChange={(v) => setData({ ...data, maxDoubleHits: v })}
          min={0}
          max={20}
        />
      )}

      {hasMaxDoubles && (
        <SelectField
          label={t('organizer.tournaments.settings.maxDoubleHitOutcome')}
          hint={t('organizer.tournaments.settings.maxDoubleHitOutcomeHelp')}
          value={data.maxDoubleHitOutcome}
          onChange={(v) =>
            setData({ ...data, maxDoubleHitOutcome: v as WizardMatchFormat['maxDoubleHitOutcome'] })
          }
          options={MAX_DOUBLE_HIT_OUTCOME_OPTIONS.map((o) => ({
            value: o.value,
            label: t(o.labelKey),
          }))}
        />
      )}

      <LevelAtTimeEditor
        value={data.levelAtTime}
        onChange={(levelAtTime) => setData({ ...data, levelAtTime })}
        t={t}
      />

      {hasAfterblow && (
        <SelectField
          label={t('organizer.tournaments.settings.afterblowMode')}
          hint={t('organizer.tournaments.settings.afterblowModeHelp')}
          value={data.afterblowMode}
          onChange={(v) => setData({ ...data, afterblowMode: v as 'full' | 'deductive' })}
          options={[
            { value: 'full', label: t('organizer.tournaments.settings.afterblowFull') },
            { value: 'deductive', label: t('organizer.tournaments.settings.afterblowDeductive') },
          ]}
        />
      )}

      {!venues && (
        <SelectField
          label={t('organizer.tournaments.settings.scoringDirection')}
          hint={t('organizer.tournaments.settings.scoringDirectionHelp')}
          value={data.scoringDirection}
          onChange={(v) =>
            setData({ ...data, scoringDirection: v as MatchFormat['scoringDirection'] })
          }
          options={[
            { value: 'normal', label: t('organizer.tournaments.settings.scoringNormal') },
            {
              value: 'reverse_zero_loses',
              label: t('organizer.tournaments.settings.scoringReverse'),
            },
          ]}
        />
      )}

      <TeamSwapFields rules={rules} venues={venues} />

      {rules.needsAudit && <RulesChangeElsewhere tournamentId={tournamentId} tab="match-format" />}
      <div className="flex justify-between mt-6">
        <button
          type="button"
          onClick={onBack}
          className="rounded-md border border-border px-4 py-2 text-sm font-semibold text-foreground-secondary hover:bg-background"
        >
          {t('actions.back')}
        </button>
        <button
          type="button"
          onClick={() => void saveAndAdvance()}
          // A chain ending in extra time is a 400 from the API's match-format
          // schema, and the editor already says why in place. Blocking here
          // means the organiser fixes it where they built it rather than
          // reading a rejected save. So is a swap rule the scoring refuses (ruling 1288).
          disabled={saving || readOnly || unsendable}
          title={readOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
          className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
        >
          {saving ? t('common.saving') : t('actions.next')}
        </button>
      </div>
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  suffix,
  hint,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  suffix?: string;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-foreground-secondary mb-1">{label}</span>
      <div className="flex items-center gap-2">
        <input
          type="number"
          value={value}
          min={min}
          max={max}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-32 rounded-md border border-border px-3 py-2 text-sm"
        />
        {suffix && <span className="text-xs text-muted">{suffix}</span>}
      </div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </label>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-foreground-secondary mb-1">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-border px-3 py-2 text-sm"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </label>
  );
}

function CheckField({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-foreground-secondary mb-1">{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </label>
  );
}
