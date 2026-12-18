'use client';

import { useId, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import {
  cardOf,
  type GoOnBy,
  type RankingCard,
  type RoundCut,
} from '@myclash/types/tournament-format';
import { ChoiceCards } from '@/components/ChoiceCards';
import { CustomFields } from './CustomFields';
import { Closed, FormatCards } from './FormatCards';
import { goOnOf, RANKING_CARDS, withCut } from './format-words';
import { RulesFormState } from './RulesFormState';
import { SizeFields } from './SizeFields';
import { TiersFields } from './TiersFields';
import type { TournamentFormatState } from './useTournamentFormat';

/** Each ranking card's words; `textTeams`: a team Tournament's, where the text names a Fighter. */
const CARD: Record<RankingCard, { title: string; text: string; textTeams?: string }> = {
  'last-round': {
    title: 'organizer.tournaments.poolRounds.lastRoundTitle',
    text: 'organizer.tournaments.poolRounds.lastRoundText',
  },
  'stage-first': {
    title: 'organizer.tournaments.poolRounds.stageFirstTitle',
    text: 'organizer.tournaments.poolRounds.stageFirstText',
    textTeams: 'organizer.tournaments.poolRounds.stageFirstTextTeams',
  },
  'score-first': {
    title: 'organizer.tournaments.poolRounds.scoreFirstTitle',
    text: 'organizer.tournaments.poolRounds.scoreFirstText',
    textTeams: 'organizer.tournaments.poolRounds.scoreFirstTextTeams',
  },
};

/**
 * A Tournament's format, for the settings Format tab and the wizard's Format step (S3): the cards
 * first (`FormatCards`), then Custom's own fields when Custom is picked, then who goes on after each
 * pool round and the ranking card (S2 part 2, Task 15) when the format has several, then the sizes
 * the pages start from. A part the Tournament no longer lets change stays shown, closed, with its
 * reason. The surface owns the Save.
 */
export function FormatFields({ format: state }: { format: TournamentFormatState }) {
  const { t } = useI18n();
  // Custom picked on a format a card also has: it stays Custom until a card is picked.
  const [customPicked, setCustomPicked] = useState(false);
  if (state.status !== 'ready') {
    return (
      <RulesFormState
        status={state.status}
        onRetry={state.reload}
        failed={t('organizer.tournaments.poolRounds.loadError')}
      />
    );
  }
  const custom = customPicked || cardOf(state.format) === 'custom';
  return (
    <div className="space-y-4">
      {state.damaged && (
        <p
          role="alert"
          className="rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
        >
          {t('organizer.tournaments.formatCards.damaged')}
        </p>
      )}
      <FormatCards state={state} custom={custom} onCustom={setCustomPicked} />
      {custom && <CustomFields state={state} />}
      <RoundsFields state={state} />
      <SizeFields state={state} />
      {state.swapDialog}
    </div>
  );
}

/** Who goes on after each pool round, and the ranking card: a format of several rounds only. */
function RoundsFields({ state }: { state: TournamentFormatState }) {
  const { t } = useI18n();
  const { format, closed } = state;
  return (
    <>
      {format.cuts.map((cut, at) => (
        <CutGroup
          key={at}
          after={at + 1}
          team={state.team}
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
              description: t((state.team ? CARD[value].textTeams : undefined) ?? CARD[value].text),
            }))}
            onChange={(ranking) => state.set({ ...format, ranking })}
            disabled={closed.cardClosed}
          />
          {closed.cardClosed && (
            <Closed why={t('organizer.tournaments.poolRounds.refusal.cardSettled')} />
          )}
        </div>
      )}
    </>
  );
}

/**
 * "After round 1": how many go on (empty: everyone), chosen overall or by Pool place, and the
 * levels (S2 part 3): with them, the number is the Upper level's.
 */
function CutGroup({
  after,
  team,
  cut,
  closed,
  onChange,
}: {
  after: number;
  /** A team Tournament: its teams go on (ruling 1427). */
  team: boolean;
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
        {t(GO_ON[cut.tiers ? 'upper' : 'all'][team ? 'team' : 'individual'])}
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
      <TiersFields tiers={cut.tiers} team={team} onChange={(tiers) => onChange({ tiers })} />
      {closed && <Closed why={t('organizer.tournaments.poolRounds.refusal.roundDrawn')} />}
    </fieldset>
  );
}

/** The cut's number: who goes on, or with levels the Upper level's, said of the kind. */
const GO_ON = {
  all: {
    individual: 'organizer.tournaments.poolRounds.goOn',
    team: 'organizer.tournaments.poolRounds.goOnTeams',
  },
  upper: {
    individual: 'organizer.tournaments.poolRounds.tiers.upper',
    team: 'organizer.tournaments.poolRounds.tiers.upperTeams',
  },
} as const;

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
