'use client';

import { useId } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import {
  FORMAT_ENDINGS,
  FORMAT_STARTS,
  teamFormatIssue,
  withRounds,
  type FormatStart,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { ENDING_WORDS, START_WORDS } from '@/lib/format-card-words';
import { Closed } from './FormatCards';
import { CLOSED_KEYS, closedWhy, ROUND_CHOICES, type ClosedReason } from './format-words';
import type { TournamentFormatState } from './useTournamentFormat';

/**
 * Custom's own fields (ruling 64: everything that runs today): the start, the pool rounds when it is
 * Pools, and the ending. A start other than Pools has one pool round (`rounds_need_pools`). An
 * option a phase of the Tournament rules out stays shown, closed, with its reason (`closedWhy`).
 */
export function CustomFields({ state }: { state: TournamentFormatState }) {
  const { t } = useI18n();
  const { format, phases, closed } = state;
  const why = (candidate: TournamentFormat) => closedWhy(candidate, phases, closed.fewestRounds);
  const withStart = (start: FormatStart): TournamentFormat => ({
    ...withRounds(format, start === 'pools' ? format.poolRounds : 1),
    start,
  });
  // A team Tournament is offered what a team runs: no Swiss, no double elimination (ruling 1432).
  const runs = (option: { next: TournamentFormat }) =>
    !state.team || teamFormatIssue(option.next) === null;
  return (
    <div className="space-y-4 rounded-md border border-border p-4">
      <Choice
        legend={t('organizer.tournaments.formatCards.custom.start')}
        options={FORMAT_STARTS.map((start) => ({
          value: start,
          label: t(START_WORDS[start]),
          next: withStart(start),
        })).filter(runs)}
        value={format.start}
        why={why}
        onPick={state.set}
      />
      {format.start === 'pools' && <RoundsLine state={state} />}
      <Choice
        legend={t('organizer.tournaments.formatCards.custom.ending')}
        options={FORMAT_ENDINGS.map((ending) => ({
          value: ending,
          label: t(ENDING_WORDS[ending]),
          next: { ...format, ending },
        })).filter(runs)}
        value={format.ending}
        why={why}
        onPick={state.set}
      />
    </div>
  );
}

/** One of Custom's radio lines; each reason that closes an option said once under it. */
function Choice<V extends string>({
  legend,
  options,
  value,
  why,
  onPick,
}: {
  legend: string;
  options: Array<{ value: V; label: string; next: TournamentFormat }>;
  value: V;
  why: (candidate: TournamentFormat) => ClosedReason | null;
  onPick: (next: TournamentFormat) => void;
}) {
  const { t } = useI18n();
  const name = useId();
  const reasons = options.map((option) => why(option.next));
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold text-foreground">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {options.map((option, at) => (
          <label key={option.value} className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              disabled={reasons[at] !== null}
              onChange={() => onPick(option.next)}
              className="accent-accent"
            />
            <span className="inline-block first-letter:uppercase">{option.label}</span>
          </label>
        ))}
      </div>
      {[...new Set(reasons)].map(
        (reason) => reason && <Closed key={reason} why={t(CLOSED_KEYS[reason])} />,
      )}
    </fieldset>
  );
}

/** "Pool rounds (1) (2) (3)": a number below the rounds the Tournament has is closed. */
function RoundsLine({ state }: { state: TournamentFormatState }) {
  const { t } = useI18n();
  const name = useId();
  const { format, closed } = state;
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold text-foreground">
        {t('organizer.tournaments.poolRounds.legend')}
      </legend>
      <div className="flex gap-4">
        {ROUND_CHOICES.map((rounds) => (
          <label key={rounds} className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="radio"
              name={name}
              value={rounds}
              checked={format.poolRounds === rounds}
              disabled={rounds < closed.fewestRounds}
              onChange={() => state.set(withRounds(format, rounds))}
              className="accent-accent"
            />
            {rounds}
          </label>
        ))}
      </div>
      {closed.fewestRounds > 1 && (
        <Closed why={t('organizer.tournaments.poolRounds.refusal.belowRounds')} />
      )}
    </fieldset>
  );
}
