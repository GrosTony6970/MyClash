'use client';

import { useId, useState, type ReactNode } from 'react';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { COUNTS_OF_WHO, EVERY_BOUNDS } from '@myclash/rulesets/team-swap-bounds';
import {
  swapRuleRefusal,
  type SwapFormat,
  type SwapRuleRefusal,
  type TeamSwapRule,
} from '@myclash/types/team-swap';
import { swapRefusalKey } from '@/lib/rules-change-refusal';

/**
 * A team Tournament's swap rule (slice 3a, calls 3, 6 and 8; rulings 1231, 1286, 1288): the ONE
 * owner of its fields, for the wizard's last step and the settings tab (through `TeamSwapFields`,
 * which shows them on a team Tournament only) and for a club ruleset's box. "Who swaps" first ("No
 * swap rule" is one of its choices), then the counts it allows, then "Every" with its bounds and
 * its unit.
 *
 * The rule stays legal while it is edited. A settings save sends leaves (`patchOf`) and the server
 * merges them onto the rule it stores, so a count change resets `every` to the count's default,
 * and a "who" change moves the count to the first one it allows: the save then carries `every`.
 * A count the scoring refuses (`swapRuleRefusal`, the server's own test) is not offered, and its
 * reason is shown. A rule it refuses (venues chosen over a points rule, survivor with best-of,
 * venues or a score counting down, or one kept by a kind switch) is shown as it stands, with the
 * reason; "No swap rule" and the choices the scoring allows stay live. "Every" keeps what is typed
 * ("4" on the way to "45"). The screens send nothing while the scoring refuses the rule or "Every"
 * does not fit: `swapHeld`, the one check of the settings tab, the wizard and a club ruleset.
 */

type Who = TeamSwapRule['who'];
type Count = TeamSwapRule['count'];

/** What a rule is played with: the rest of the format (its unit, best-of and direction). */
export type SwapScoring = Omit<SwapFormat, 'teamSwap'>;

/** The counts each "who" allows (design call 7), in the order offered: the schema's own pairs. */
const COUNTS: Record<Who, readonly [Count, ...Count[]]> = COUNTS_OF_WHO;

/** Where `every` starts when its count is chosen. */
const EVERY_DEFAULT: Record<Count, number> = { seconds: 30, exchanges: 3, points: 5 };

/** Why the scoring refuses `rule`; null when it plays it, or none. */
function refusalOf(rule: TeamSwapRule | null, scoring: SwapScoring): SwapRuleRefusal | null {
  return swapRuleRefusal({ ...scoring, teamSwap: rule ?? undefined });
}

/** Whether "Every" is a whole number inside its count's bounds (the engine's `EVERY_BOUNDS`). */
function everyFits(rule: TeamSwapRule): boolean {
  const { min, max } = EVERY_BOUNDS[rule.count];
  return Number.isInteger(rule.every) && rule.every >= min && rule.every <= max;
}

/**
 * Whether a screen must not send `rule`: the scoring refuses it, its count is not one its "who"
 * allows (a stored one team at a time on points), or "Every" does not fit. The server would
 * refuse each, in its own English. "No swap rule" is always sent.
 */
export function swapHeld(rule: TeamSwapRule | null, scoring: SwapScoring): boolean {
  return (
    rule !== null &&
    (refusalOf(rule, scoring) !== null ||
      !COUNTS[rule.who].includes(rule.count) ||
      !everyFits(rule))
  );
}

/** The counts `who` allows that the scoring plays, and the refusals of the others. */
export function countsFor(who: Who, scoring: SwapScoring) {
  const offered: Count[] = [];
  const refused: SwapRuleRefusal[] = [];
  for (const count of COUNTS[who]) {
    const refusal = refusalOf({ who, count, every: EVERY_DEFAULT[count] }, scoring);
    if (refusal) refused.push(refusal);
    else offered.push(count);
  }
  return { offered, refused };
}

/** The rule after a "who" pick: its count kept where allowed, else the first allowed one. */
export function withWho(
  rule: TeamSwapRule | null,
  who: Who | 'none',
  scoring: SwapScoring,
): TeamSwapRule | null {
  if (who === 'none') return null;
  const { offered } = countsFor(who, scoring);
  // The schema's key order, as the server answers the rule: the form compares it as JSON text.
  if (rule && offered.includes(rule.count)) return { count: rule.count, every: rule.every, who };
  // Survivor's one count may be refused (best-of, venues, counting down): the rule is then
  // refused as it stands, shown with its reason.
  const count = offered[0] ?? COUNTS[who][0];
  return { count, every: EVERY_DEFAULT[count], who };
}

/** The rule after a count pick: `every` starts again at the count's default. */
export function withCount(rule: TeamSwapRule, count: Count): TeamSwapRule {
  return { count, every: EVERY_DEFAULT[count], who: rule.who };
}

/** Whole literal keys (the i18n reverse sweep reads them as text). */
const COUNT_KEY: Record<Count, string> = {
  seconds: 'organizer.tournaments.settings.teamSwap.seconds',
  exchanges: 'organizer.tournaments.settings.teamSwap.exchanges',
  points: 'organizer.tournaments.settings.teamSwap.points',
};
const UNIT_KEY: Record<Count, string> = {
  seconds: 'organizer.tournaments.settings.teamSwap.unitSeconds',
  exchanges: 'organizer.tournaments.settings.teamSwap.unitExchanges',
  points: 'organizer.tournaments.settings.teamSwap.unitPoints',
};
const RULE_KEY: Record<Count, string> = {
  seconds: 'organizer.tournaments.settings.teamSwap.ruleSeconds',
  exchanges: 'organizer.tournaments.settings.teamSwap.ruleExchanges',
  points: 'organizer.tournaments.settings.teamSwap.rulePoints',
};
const WHO_KEY: Record<Who | 'none', string> = {
  none: 'organizer.tournaments.settings.teamSwap.none',
  together: 'organizer.tournaments.settings.teamSwap.together',
  alternating: 'organizer.tournaments.settings.teamSwap.alternating',
  own: 'organizer.tournaments.settings.teamSwap.own',
};

/**
 * "Both teams together, every 5 points"; "Each team on its own, 5 points" (survivor's N is what
 * each fighter may take, not a cadence); "No swap rule".
 */
export function ruleWords(rule: TeamSwapRule | null, t: Translator): string {
  if (!rule) return t(WHO_KEY.none);
  const key =
    rule.who === 'own' ? 'organizer.tournaments.settings.teamSwap.ruleOwn' : RULE_KEY[rule.count];
  return t(key, { who: t(WHO_KEY[rule.who]), every: rule.every });
}

const LABEL = 'mb-1 block text-xs font-medium text-foreground-secondary';

interface Option {
  value: string;
  label: string;
  /** Shown as it stands, never offered (a refused rule's count). */
  disabled?: boolean;
}

/** One of the rule's choices: "Who swaps", "Counted in". */
function SwapSelect(props: {
  id: string;
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  /** The id of the words that say why a choice is missing or refused. */
  describedBy?: string;
}) {
  return (
    <div>
      <label htmlFor={props.id} className={LABEL}>
        {props.label}
      </label>
      <select
        id={props.id}
        aria-describedby={props.describedBy}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className="w-full rounded-md border border-border px-3 py-2 text-sm"
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * "Every" (survivor's "Each fighter may take": N is no cadence, HIERARCHY, Survivor), bounded by
 * the rule's count, with its unit. It keeps the text typed: an empty box is
 * 0 in the rule, and "4" on the way to "45" stays, both held by `swapHeld` until they fit. A value
 * set from outside (a count change, Reset) replaces the text. While it does not fit, the bounds
 * are said in words, not by the colour and the held Save alone; the input names its unit and
 * that line (`aria-describedby`).
 */
function EveryField({
  id,
  rule,
  onChange,
}: {
  id: string;
  rule: TeamSwapRule;
  onChange: (rule: TeamSwapRule) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft !== null && Object.is(Number(draft), rule.every) ? draft : String(rule.every);
  const fits = everyFits(rule);
  const unit = t(UNIT_KEY[rule.count]);
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {rule.who === 'own'
          ? t('organizer.tournaments.settings.teamSwap.everyOwn')
          : t('organizer.tournaments.settings.teamSwap.every')}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="number"
          value={shown}
          {...EVERY_BOUNDS[rule.count]}
          aria-invalid={!fits || undefined}
          aria-describedby={fits ? `${id}-unit` : `${id}-unit ${id}-bounds`}
          onChange={(e) => {
            setDraft(e.target.value);
            onChange({ ...rule, every: Number(e.target.value) });
          }}
          className={`w-32 rounded-md border px-3 py-2 text-sm ${fits ? 'border-border' : 'border-danger'}`}
        />
        <span id={`${id}-unit`} className="text-xs text-muted">
          {unit}
        </span>
      </div>
      {!fits && (
        <p id={`${id}-bounds`} className="mt-1 text-xs text-danger">
          {t('organizer.tournaments.settings.teamSwap.bounds', {
            ...EVERY_BOUNDS[rule.count],
            unit,
          })}
        </p>
      )}
    </div>
  );
}

/** A refused rule as it stands, and the reasons a count is refused or not offered. */
function SwapReasons({
  rule,
  refusal,
  reasons,
  reasonsId,
}: {
  rule: TeamSwapRule | null;
  refusal: SwapRuleRefusal | null;
  reasons: SwapRuleRefusal[];
  /** "Counted in" names the reasons by this id (`aria-describedby`), and "Who swaps" a refusal. */
  reasonsId: string;
}) {
  const { t } = useI18n();
  // A refusal is always one of the reasons, so its line sits inside what "Counted in" names. A
  // best-of, unit or direction change elsewhere on the page can refuse the rule: said out loud.
  // The live region stays in the page, empty, while there is no reason: a screen reader announces
  // a `status` region's change only once the region is already there.
  return (
    <div id={reasonsId} role="status">
      {refusal && (
        <p className="text-xs font-medium text-danger">
          {t('organizer.tournaments.settings.teamSwap.unplayable', { rule: ruleWords(rule, t) })}
        </p>
      )}
      {reasons.map((reason) => (
        <p key={reason.code} className={refusal ? 'text-xs text-danger' : 'text-xs text-muted'}>
          {t(swapRefusalKey(reason.code))}
        </p>
      ))}
    </div>
  );
}

interface ControlProps {
  value: TeamSwapRule | null;
  onChange: (rule: TeamSwapRule | null) => void;
  /** What the rule is played with: venues take no points rule (ruling 1288), nor survivor. */
  scoring: SwapScoring;
  /** The "modified" badge and Reset of the whole rule (the settings tab's `startAffordance`). */
  affordance?: { badge: ReactNode; reset: ReactNode };
  /** A line under the title (a club ruleset's "team Tournaments only"). */
  hint?: string;
  disabled?: boolean;
  /**
   * The "who" choices offered (a team bout card's own: Relay has no survivor, Survivor is only
   * its own). One choice is no choice: "Who swaps" is not shown. Default: all four.
   */
  whos?: ReadonlyArray<Who | 'none'>;
}

/** Every "who" choice, in the order offered. */
const WHOS = ['none', 'together', 'alternating', 'own'] as const;

/** What the fields offer for `value`, and the refusals they say. */
function swapView(
  value: TeamSwapRule | null,
  scoring: SwapScoring,
  t: Translator,
  whos: ReadonlyArray<Who | 'none'>,
) {
  const refusal = refusalOf(value, scoring);
  const counts = value ? countsFor(value.who, scoring) : null;
  // A refused rule's count is shown as it stands, never offered.
  const shown =
    value && counts ? (refusal ? [...counts.offered, value.count] : counts.offered) : [];
  return {
    refusal,
    reasons: refusal ? [refusal] : (counts?.refused ?? []),
    whoOptions: whos.map((who) => ({
      value: who,
      label: t(WHO_KEY[who]),
    })),
    countOptions: shown.map((count) => ({
      value: count,
      label: t(COUNT_KEY[count]),
      disabled: !counts?.offered.includes(count),
    })),
  };
}

/** The rule's fields. */
export function TeamSwapControl({
  value,
  onChange,
  scoring,
  affordance,
  hint,
  disabled,
  whos = WHOS,
}: ControlProps) {
  const { t } = useI18n();
  const id = useId();
  const { refusal, reasons, whoOptions, countOptions } = swapView(value, scoring, t, whos);

  return (
    <fieldset disabled={disabled} className="space-y-3 rounded-md border border-border p-3">
      <legend className="px-1 text-xs font-semibold text-foreground-secondary">
        {t('organizer.tournaments.settings.teamSwap.title')}
      </legend>
      <div className="flex items-center gap-2 text-xs text-muted">
        <span>{hint ?? t('organizer.tournaments.settings.teamSwap.help')}</span>
        {affordance?.badge}
        <span className="ml-auto">{affordance?.reset}</span>
      </div>
      {whoOptions.length > 1 && (
        <SwapSelect
          id={`${id}-who`}
          label={t('organizer.tournaments.settings.teamSwap.who')}
          value={value?.who ?? 'none'}
          options={whoOptions}
          onChange={(who) => onChange(withWho(value, who as Who | 'none', scoring))}
          describedBy={refusal ? `${id}-reasons` : undefined}
        />
      )}
      {value && (
        <SwapSelect
          id={`${id}-count`}
          label={t('organizer.tournaments.settings.teamSwap.count')}
          value={value.count}
          options={countOptions}
          onChange={(count) => onChange(withCount(value, count as Count))}
          describedBy={reasons.length > 0 ? `${id}-reasons` : undefined}
        />
      )}
      {value && !refusal && <EveryField id={`${id}-every`} rule={value} onChange={onChange} />}
      <SwapReasons rule={value} refusal={refusal} reasons={reasons} reasonsId={`${id}-reasons`} />
    </fieldset>
  );
}
