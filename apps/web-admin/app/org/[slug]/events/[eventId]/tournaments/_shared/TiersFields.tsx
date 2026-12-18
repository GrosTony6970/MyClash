'use client';

import { useId } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import type { RoundTiers, WayBack } from '@myclash/types/tournament-format';
import { ChoiceCards } from '@/components/ChoiceCards';
import { goOnOf } from './format-words';

/** The levels a cut gets when Marie turns them on: everyone else Lower, for their places. */
const FIRST_TIERS: RoundTiers = { lower: null, back: { way: 'places' } };

const WAYS: Array<{ way: WayBack['way']; title: string; text: string }> = [
  {
    way: 'places',
    title: 'organizer.tournaments.poolRounds.tiers.placesTitle',
    text: 'organizer.tournaments.poolRounds.tiers.placesText',
  },
  {
    way: 'seats',
    title: 'organizer.tournaments.poolRounds.tiers.seatsTitle',
    text: 'organizer.tournaments.poolRounds.tiers.seatsText',
  },
  {
    way: 'common',
    title: 'organizer.tournaments.poolRounds.tiers.commonTitle',
    text: 'organizer.tournaments.poolRounds.tiers.commonText',
  },
];

/** The way back of a card, the seats kept when there were some. */
function backOf(way: WayBack['way'], before: WayBack): WayBack {
  if (way !== 'seats') return { way };
  return { way, seats: before.way === 'seats' ? before.seats : 1 };
}

/**
 * The levels after a pool round (S2 part 3, Task 12; decisions 10, 26, 29): a switch; when on, the
 * Lower level's number (empty: everyone else still in) and what the Lower Pools are for, on three
 * cards: places only, seats of the next step (a number), or one common table. The Upper level's
 * number is the cut's own field, relabelled by `CutGroup`. Closed with the cut.
 */
export function TiersFields({
  tiers,
  team,
  onChange,
}: {
  tiers: RoundTiers | null;
  /** A team Tournament: its Lower level is a number of teams (slice 6 part 2). */
  team: boolean;
  onChange: (tiers: RoundTiers | null) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={tiers !== null}
          onChange={(e) => onChange(e.target.checked ? FIRST_TIERS : null)}
          className="accent-accent"
        />
        {t('organizer.tournaments.poolRounds.tiers.switch')}
      </label>
      {tiers && (
        <>
          <LowerField tiers={tiers} team={team} onChange={onChange} />
          <ChoiceCards
            legend={t('organizer.tournaments.poolRounds.tiers.wayLegend')}
            value={tiers.back.way}
            options={WAYS.map(({ way, title, text }) => ({
              value: way,
              title: t(title),
              description: t(text),
            }))}
            onChange={(way) => onChange({ ...tiers, back: backOf(way, tiers.back) })}
          />
          {tiers.back.way === 'seats' && (
            <SeatsField tiers={tiers} seats={tiers.back.seats} onChange={onChange} />
          )}
        </>
      )}
    </div>
  );
}

type FieldProps = { tiers: RoundTiers; onChange: (tiers: RoundTiers | null) => void };

/** "Lower level: Fighters" (or teams), empty for everyone else still in. */
function LowerField({ tiers, team, onChange }: FieldProps & { team: boolean }) {
  const { t } = useI18n();
  return (
    <label className="flex flex-wrap items-center gap-3 text-sm text-foreground-secondary">
      {t(
        team
          ? 'organizer.tournaments.poolRounds.tiers.lowerTeams'
          : 'organizer.tournaments.poolRounds.tiers.lower',
      )}
      <input
        type="number"
        min={2}
        max={500}
        value={tiers.lower ?? ''}
        onChange={(e) => {
          const lower = goOnOf(e.target.value);
          if (lower !== undefined) onChange({ ...tiers, lower });
        }}
        className="w-24 rounded-md border border-border px-3 py-1.5 text-sm"
      />
      <span className="text-xs text-muted">
        {t('organizer.tournaments.poolRounds.tiers.lowerHelp')}
      </span>
    </label>
  );
}

/** "Number of seats" of the next step for the Lower Pools. */
function SeatsField({ tiers, seats, onChange }: FieldProps & { seats: number }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <label
      htmlFor={id}
      className="flex flex-wrap items-center gap-3 text-sm text-foreground-secondary"
    >
      {t('organizer.tournaments.poolRounds.tiers.seats')}
      <input
        id={id}
        type="number"
        min={1}
        max={500}
        value={seats}
        onChange={(e) => {
          const typed = goOnOf(e.target.value);
          if (typed) onChange({ ...tiers, back: { way: 'seats', seats: typed } });
        }}
        className="w-24 rounded-md border border-border px-3 py-1.5 text-sm"
      />
    </label>
  );
}
