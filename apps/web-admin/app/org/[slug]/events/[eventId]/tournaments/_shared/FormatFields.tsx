'use client';

import { useId } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import {
  withRounds,
  type GoOnBy,
  type RankingCard,
  type RoundCut,
} from '@myclash/types/tournament-format';
import { ChoiceCards } from '@/components/ChoiceCards';
import { goOnOf, RANKING_CARDS, ROUND_CHOICES, withCut } from './format-words';
import { RulesFormState } from './RulesFormState';
import { TiersFields } from './TiersFields';
import type { TournamentFormatState } from './useTournamentFormat';

const CARD: Record<RankingCard, { title: string; text: string }> = {
  'last-round': {
    title: 'organizer.tournaments.poolRounds.lastRoundTitle',
    text: 'organizer.tournaments.poolRounds.lastRoundText',
  },
  'stage-first': {
    title: 'organizer.tournaments.poolRounds.stageFirstTitle',
    text: 'organizer.tournaments.poolRounds.stageFirstText',
  },
  'score-first': {
    title: 'organizer.tournaments.poolRounds.scoreFirstTitle',
    text: 'organizer.tournaments.poolRounds.scoreFirstText',
  },
};

/**
 * The pool rounds of a Tournament, who goes on after each and the ranking card (S2 part 2, Task 15;
 * spec "Format"), for the settings Format tab and the wizard's Format step. One round shows the
 * rounds line alone; a team Tournament shows nothing (one round, 0313). A part the Tournament no
 * longer lets change stays shown, closed, with its reason. The surface owns the Save.
 */
export function FormatFields({ format: state }: { format: TournamentFormatState }) {
  const { t } = useI18n();
  if (state.status !== 'ready') {
    return (
      <RulesFormState
        status={state.status}
        onRetry={state.reload}
        failed={t('organizer.tournaments.poolRounds.loadError')}
      />
    );
  }
  if (state.team) return null;
  const { format, closed } = state;
  return (
    <div className="space-y-4">
      <RoundsLine state={state} />
      {format.cuts.map((cut, at) => (
        <CutGroup
          key={at}
          after={at + 1}
          cut={cut}
          closed={closed.cutClosed[at] ?? false}
          onChange={(change) => state.set(withCut(format, at + 1, change))}
        />
      ))}
      {format.poolRounds > 1 && (
        <div className="space-y-2">
          <ChoiceCards
            legend={t('organizer.tournaments.poolRounds.ranking')}
            value={format.ranking}
            options={RANKING_CARDS.map((value) => ({
              value,
              title: t(CARD[value].title),
              description: t(CARD[value].text),
            }))}
            onChange={(ranking) => state.set({ ...format, ranking })}
            disabled={closed.cardClosed}
          />
          {closed.cardClosed && (
            <Closed why={t('organizer.tournaments.poolRounds.refusal.cardSettled')} />
          )}
        </div>
      )}
    </div>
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

/**
 * "After round 1": how many go on (empty: everyone), chosen overall or by Pool place, and the
 * levels (S2 part 3): with them, the number is the Upper level's.
 */
function CutGroup({
  after,
  cut,
  closed,
  onChange,
}: {
  after: number;
  cut: RoundCut;
  closed: boolean;
  onChange: (change: Partial<RoundCut>) => void;
}) {
  const { t } = useI18n();
  return (
    <fieldset disabled={closed} className="space-y-3 rounded-md border border-border p-4">
      <legend className="px-1 text-sm font-semibold text-foreground">
        {t('organizer.tournaments.poolRounds.afterRound', { round: after })}
      </legend>
      <label className="flex flex-wrap items-center gap-3 text-sm text-foreground-secondary">
        {cut.tiers
          ? t('organizer.tournaments.poolRounds.tiers.upper')
          : t('organizer.tournaments.poolRounds.goOn')}
        <input
          type="number"
          min={2}
          max={500}
          value={cut.goOn ?? ''}
          onChange={(e) => {
            const goOn = goOnOf(e.target.value);
            if (goOn !== undefined) onChange({ goOn });
          }}
          className="w-24 rounded-md border border-border px-3 py-1.5 text-sm"
        />
        <span className="text-xs text-muted">{t('organizer.tournaments.poolRounds.goOnHelp')}</span>
      </label>
      <ChosenBy by={cut.by} onChange={(by) => onChange({ by })} />
      <TiersFields tiers={cut.tiers} onChange={(tiers) => onChange({ tiers })} />
      {closed && <Closed why={t('organizer.tournaments.poolRounds.refusal.roundDrawn')} />}
    </fieldset>
  );
}

const WAYS: Array<[GoOnBy, string, string]> = [
  [
    'overall',
    'organizer.tournaments.poolRounds.overall',
    'organizer.tournaments.poolRounds.overallHelp',
  ],
  [
    'by-pool-place',
    'organizer.tournaments.poolRounds.byPoolPlace',
    'organizer.tournaments.poolRounds.byPoolPlaceHelp',
  ],
];

/** "Chosen: (•) Overall ( ) By Pool place", each with its sentence. */
function ChosenBy({ by, onChange }: { by: GoOnBy; onChange: (by: GoOnBy) => void }) {
  const { t } = useI18n();
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={t('organizer.tournaments.poolRounds.chosen')}
      className="space-y-1"
    >
      {WAYS.map(([way, label, help]) => (
        <label key={way} className="flex items-baseline gap-2 text-sm text-foreground">
          <input
            type="radio"
            name={name}
            checked={by === way}
            onChange={() => onChange(way)}
            className="accent-accent"
          />
          <span>{t(label)}</span>
          <span className="text-xs text-muted">{t(help)}</span>
        </label>
      ))}
    </div>
  );
}

function Closed({ why }: { why: string }) {
  return <p className="text-xs font-medium text-warning">{why}</p>;
}
