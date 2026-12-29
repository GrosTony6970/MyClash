'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { doublesMayDraw } from '@myclash/types/level-chains';
import { formatOrDamaged, storedUses } from '@myclash/types/tournament-format';
import { DOUBLES_NO_DRAW_KEY } from '@/lib/rules-change-refusal';
import {
  matchFormatForm,
  MAX_DOUBLE_HIT_OUTCOME_OPTIONS,
  type WizardMatchFormat,
} from './match-format-form';
import { teamRulesHeld } from './DuelsFields';
import { LevelAtTimeEditor, levelChainsAreValid } from './LevelAtTimeEditor';
import { PhaseGrid } from './PhaseGrid';
import { CheckField, NumberField, SelectField } from './rule-fields';
import { roundsHidden } from './team-bout';
import { TeamBoutCards } from './TeamBoutCards';
import { isTeam, survivorHidesCap, type SwapRules } from './TeamSwapFields';

/**
 * The Match rules form: the ONE owner of its fields, for the wizard's step and the settings tab
 * (wizard plan, B5, D20). Each surface owns only its heading, its save and its way out. The
 * fields come in sections: the team bout, Scoring, Clock, the per-phase grid, Doubles and
 * afterblow, then the level rules. A field the ruleset has no use for is not shown, so never sent.
 */

type MatchFormat = WizardMatchFormat;

/** The flags of `ruleset_grammar` this form reads. */
interface GrammarFlags {
  hasAfterblow: boolean;
  hasMaxDoubles: boolean;
  hasVenues: boolean;
  hasPoolDraws: boolean;
  hasPerBout: boolean;
}

/** What the ruleset says it has (`ruleset_grammar` on the Tournament's read). */
function grammarOf(row: Record<string, unknown> | null): GrammarFlags {
  const grammar = row?.['ruleset_grammar'] as Partial<GrammarFlags> | undefined;
  return {
    hasAfterblow: Boolean(grammar?.hasAfterblow),
    // Only `Generic_PointsCap` says it has no doubles ceiling.
    hasMaxDoubles: grammar?.hasMaxDoubles !== false,
    // Only a ruleset that says it has no venues (Points cap) hides the choice: the server forces points there.
    hasVenues: grammar?.hasVenues !== false,
    // Only a ruleset that says it has no draws hides the settings that record one.
    hasPoolDraws: grammar?.hasPoolDraws !== false,
    // Only a ruleset whose score is no total (TF_v1) says it has no number per bout.
    hasPerBout: grammar?.hasPerBout !== false,
  };
}

/** Venues mode: counts up from nothing, so no point cap and no direction (the server resolves 'normal'). */
const venuesOn = (rules: SwapRules): boolean =>
  grammarOf(rules.row).hasVenues && rules.form?.scoringUnit === 'venues';

/** A stored result of the doubles limit that may draw, on a ruleset with no draws. */
const doublesRefused = (rules: SwapRules, data: MatchFormat): boolean =>
  !grammarOf(rules.row).hasPoolDraws && doublesMayDraw(data.maxDoubleHitOutcome);

/**
 * Whether a save must wait: a level chain that cannot be played or a draw the ruleset does not have
 * (the API refuses both, and the form says why in place), or a team rule the scoring refuses
 * (ruling 1288).
 */
export function matchRulesHeld(rules: SwapRules): boolean {
  const { form } = rules;
  if (!form) return true;
  const { hasPoolDraws } = grammarOf(rules.row);
  return (
    !levelChainsAreValid(form.levelAtTime, hasPoolDraws) ||
    doublesRefused(rules, form) ||
    teamRulesHeld(rules, venuesOn(rules))
  );
}

/** What every section reads: the form, what the ruleset starts from (none: no badge), a setter. */
interface Part {
  rules: SwapRules;
  data: MatchFormat;
  start: MatchFormat | null;
  set: (next: Partial<MatchFormat>) => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-sm font-semibold text-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}

export function MatchRulesFields({
  rules,
  tournamentId,
}: {
  rules: SwapRules;
  tournamentId: string;
}) {
  const { t } = useI18n();
  const { form: data, setForm } = rules;
  if (!data) return null;
  // What the ruleset starts a Tournament from at its pinned version (ruling 51): the "modified"
  // badge and Reset compare with it; with none, neither shows.
  const start = rules.rules?.start ? matchFormatForm(rules.rules.start) : null;
  const part: Part = { rules, data, start, set: (next) => setForm({ ...data, ...next }) };
  return (
    <div className="space-y-6">
      <TeamBoutCards
        rules={rules}
        tournamentId={tournamentId}
        venues={venuesOn(rules)}
        start={start?.teamSwap}
      />
      <ScoringSection {...part} />
      <ClockSection {...part} />
      <Section title={t('organizer.tournaments.settings.ruleSections.perPhase')}>
        <PhaseGrid
          data={data}
          start={start}
          loaded={rules.rules?.matchFormat.bestOf}
          set={part.set}
          rounds={!roundsHidden(data, isTeam(rules))}
          venues={venuesOn(rules)}
          uses={storedUses(formatOrDamaged(rules.row?.format_json))}
        />
      </Section>
      <DoublesSection {...part} />
      <LevelAtTimeEditor
        value={data.levelAtTime}
        poolDraws={grammarOf(rules.row).hasPoolDraws}
        onChange={(levelAtTime) => part.set({ levelAtTime })}
        t={t}
      />
    </div>
  );
}

/**
 * How a bout is scored: the unit, then the cap and its direction, or venues' stop rule. Last, how
 * Pools of different sizes compare, where the ruleset offers it.
 */
function ScoringSection({ rules, data, start, set }: Part) {
  const { t } = useI18n();
  const venues = venuesOn(rules);
  return (
    <Section title={t('organizer.tournaments.settings.ruleSections.scoring')}>
      {grammarOf(rules.row).hasVenues && (
        <SelectField
          label={t('organizer.tournaments.settings.scoringUnitLabel')}
          hint={t('organizer.tournaments.settings.scoringUnitHelp')}
          value={data.scoringUnit}
          defaultValue={start?.scoringUnit}
          onChange={(v) => set({ scoringUnit: v as MatchFormat['scoringUnit'] })}
          options={[
            { value: 'points', label: t('organizer.tournaments.settings.scoringUnitPoints') },
            { value: 'venues', label: t('organizer.tournaments.settings.scoringUnitVenues') },
          ]}
        />
      )}
      {!venues && !survivorHidesCap(rules, venues) && (
        <NumberField
          label={t('organizer.tournaments.settings.pointCap')}
          hint={t('organizer.tournaments.settings.pointCapHelp')}
          value={data.pointCap}
          defaultValue={start?.pointCap}
          onChange={(v) => set({ pointCap: v })}
          min={1}
          max={100}
        />
      )}
      {!venues && <DirectionField data={data} start={start} set={set} />}
      {venues && (
        <CheckField
          label={t('organizer.tournaments.settings.stopWhenDecidedLabel')}
          hint={t('organizer.tournaments.settings.stopWhenDecidedHelp')}
          checked={data.stopWhenDecided}
          defaultValue={start?.stopWhenDecided}
          onChange={(v) => set({ stopWhenDecided: v })}
          on={t('admin.common.yes')}
          off={t('admin.common.no')}
        />
      )}
      {grammarOf(rules.row).hasPerBout && <PerBoutField data={data} start={start} set={set} />}
    </Section>
  );
}

/** Pools of different sizes: rank them per bout fought. */
function PerBoutField({ data, start, set }: Omit<Part, 'rules'>) {
  const { t } = useI18n();
  return (
    <CheckField
      label={t('organizer.tournaments.settings.comparePerBoutLabel')}
      hint={t('organizer.tournaments.settings.comparePerBoutHelp')}
      checked={data.comparePerBout}
      defaultValue={start?.comparePerBout}
      onChange={(v) => set({ comparePerBout: v })}
      on={t('admin.common.yes')}
      off={t('admin.common.no')}
    />
  );
}

function DirectionField({ data, start, set }: Omit<Part, 'rules'>) {
  const { t } = useI18n();
  return (
    <SelectField
      label={t('organizer.tournaments.settings.scoringDirection')}
      hint={t('organizer.tournaments.settings.scoringDirectionHelp')}
      value={data.scoringDirection}
      defaultValue={start?.scoringDirection}
      onChange={(v) => set({ scoringDirection: v as MatchFormat['scoringDirection'] })}
      options={[
        { value: 'normal', label: t('organizer.tournaments.settings.scoringNormal') },
        { value: 'reverse_zero_loses', label: t('organizer.tournaments.settings.scoringReverse') },
      ]}
    />
  );
}

function ClockSection({ data, start, set }: Part) {
  const { t } = useI18n();
  return (
    <Section title={t('organizer.tournaments.settings.ruleSections.clock')}>
      <SelectField
        label={t('organizer.tournaments.settings.timerMode')}
        hint={t('organizer.tournaments.settings.timerModeHelp')}
        value={data.timerMode}
        defaultValue={start?.timerMode}
        onChange={(v) => set({ timerMode: v as MatchFormat['timerMode'] })}
        options={[
          { value: 'countdown', label: t('organizer.tournaments.settings.timerCountdown') },
          { value: 'countup', label: t('organizer.tournaments.settings.timerCountup') },
        ]}
      />
      <NumberField
        label={t('organizer.tournaments.settings.softClock')}
        hint={t('organizer.tournaments.settings.softClockHelp')}
        value={data.softClockLimitSeconds}
        defaultValue={start?.softClockLimitSeconds}
        onChange={(v) => set({ softClockLimitSeconds: v })}
        min={0}
        max={600}
        suffix="s"
      />
    </Section>
  );
}

/** The doubles ceiling and its outcome, and the afterblow mode: each only where the ruleset has it. */
function DoublesSection({ rules, data, start, set }: Part) {
  const { t } = useI18n();
  const { hasAfterblow, hasMaxDoubles, hasPoolDraws } = grammarOf(rules.row);
  if (!hasMaxDoubles && !hasAfterblow) return null;
  return (
    <Section title={t('organizer.tournaments.settings.ruleSections.doubles')}>
      {hasMaxDoubles && (
        <NumberField
          label={t('organizer.tournaments.settings.maxDoubleHits')}
          hint={t('organizer.tournaments.settings.maxDoubleHitsHelp')}
          value={data.maxDoubleHits}
          defaultValue={start?.maxDoubleHits}
          onChange={(v) => set({ maxDoubleHits: v })}
          min={0}
          max={20}
        />
      )}
      {hasMaxDoubles && (
        <SelectField
          label={t('organizer.tournaments.settings.maxDoubleHitOutcome')}
          hint={t('organizer.tournaments.settings.maxDoubleHitOutcomeHelp')}
          value={data.maxDoubleHitOutcome}
          defaultValue={start?.maxDoubleHitOutcome}
          onChange={(v) => set({ maxDoubleHitOutcome: v as MatchFormat['maxDoubleHitOutcome'] })}
          // A stored result the ruleset refuses stays listed: the box must say what is stored.
          options={MAX_DOUBLE_HIT_OUTCOME_OPTIONS.filter(
            ({ value }) =>
              hasPoolDraws || !doublesMayDraw(value) || value === data.maxDoubleHitOutcome,
          ).map((o) => ({ value: o.value, label: t(o.labelKey) }))}
        />
      )}
      {hasMaxDoubles && doublesRefused(rules, data) && (
        <p className="text-xs text-danger">{t(DOUBLES_NO_DRAW_KEY)}</p>
      )}
      {hasAfterblow && (
        <SelectField
          label={t('organizer.tournaments.settings.afterblowMode')}
          hint={t('organizer.tournaments.settings.afterblowModeHelp')}
          value={data.afterblowMode}
          defaultValue={start?.afterblowMode}
          onChange={(v) => set({ afterblowMode: v as MatchFormat['afterblowMode'] })}
          options={[
            { value: 'full', label: t('organizer.tournaments.settings.afterblowFull') },
            { value: 'deductive', label: t('organizer.tournaments.settings.afterblowDeductive') },
          ]}
        />
      )}
    </Section>
  );
}
