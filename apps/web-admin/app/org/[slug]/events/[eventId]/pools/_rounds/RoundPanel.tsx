'use client';

import { useId, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { ConfirmDialog } from '@myclash/ui';
import { POOL_SIZES, type PoolRoundState } from '@myclash/types/tournament-format';
import { RegenerateConfirms } from '../RegenerateConfirms';
import { sizeBody, type DrawChoices, type RoundSize } from './round-actions';

/** A Pool size is 3 to 12 (ruling 68). */
const SIZE_BOUNDS = { min: POOL_SIZES.min, max: POOL_SIZES.max };
import { TiePick, tiesPicked } from './TiePick';
import { useRoundWrites } from './useRoundWrites';
import { OverBlockNotice } from '@/components/OverBlockNotice';
import { useTiePicks } from './useTiePicks';

const NO_SIZE: RoundSize = {
  poolCount: '',
  targetSize: '',
  lower: { poolCount: '', targetSize: '' },
};
const DEFAULT_CHOICES: DrawChoices = { how: 'balanced', keepMetApart: true, keepClubsApart: true };

interface RoundPanelProps {
  tournamentId: string;
  state: PoolRoundState;
  /** The round's `drawnAt` as the Pools read gave it: sent back as it came for a new draw. */
  drawnAt: string | null;
  readOnly: boolean;
  names: { nameOf: (id: string) => string; poolNameOf: (id: string) => string | null };
  onChanged: () => void;
}

/**
 * The side panel of pool round 2 or 3 on the Pools page (S2 part 2, Task 16; spec "Pools page"):
 * where the round stands, its size, prepare, how the new Pools are made, the ties at the cut, and
 * "Draw round 2", closed with its reason until the round before is over and every tie picked.
 */
export function RoundPanel({
  tournamentId,
  state,
  drawnAt,
  readOnly,
  names,
  onChanged,
}: RoundPanelProps) {
  const { t } = useI18n();
  const tie = useTiePicks(state);
  const writes = useRoundWrites(tournamentId, state.round, onChanged, tie.next);
  const [size, setSize] = useState(NO_SIZE);
  const [choices, setChoices] = useState(DEFAULT_CHOICES);
  const tiered = state.tiers !== null;
  const closed = writes.busy || readOnly;
  return (
    <div className="space-y-4">
      <RoundStatus state={state} />
      <OverBlockNotice overBlock={writes.overBlock} />
      {state.state !== 'drawn' && (
        <SizeFields
          size={size}
          onChange={setSize}
          onPrepare={() => void writes.prepare(size, tiered)}
          again={state.state === 'prepared'}
          round={state.round}
          tiered={tiered}
          closed={closed}
        />
      )}
      <ChoiceFields choices={choices} onChange={setChoices} />
      {tie.ties.length > 0 && (
        <TiePick ties={tie.ties} pick={tie.pick} onPick={tie.setPick} tiered={tiered} {...names} />
      )}
      <DrawButton
        state={state}
        writes={writes}
        why={drawWaits(state, tie.ties, tie.pick, t)}
        closed={closed}
        onDraw={() =>
          void writes.draw(drawBody(state, { choices, picks: tie.picks(), size, drawnAt }))
        }
      />
      {state.state !== 'missing' && (
        <DeleteRound round={state.round} writes={writes} closed={closed} />
      )}
    </div>
  );
}

/** What a draw sends: the choices, the picks of the ties, sizes when nothing is prepared, `again`. */
function drawBody(
  state: PoolRoundState,
  form: {
    choices: DrawChoices;
    picks: string[][] | undefined;
    size: RoundSize;
    drawnAt: string | null;
  },
) {
  return {
    ...form.choices,
    ...(form.picks ? { tiePicks: form.picks } : {}),
    ...(state.state === 'missing' ? sizeBody(form.size, state.tiers !== null) : {}),
    ...(state.state === 'drawn' && form.drawnAt ? { again: { drawnAt: form.drawnAt } } : {}),
  };
}

/** "Draw round 2" (again, on a drawn round), why it waits, and the confirm of fought bouts. */
function DrawButton({
  state,
  writes,
  why,
  closed,
  onDraw,
}: {
  state: PoolRoundState;
  writes: ReturnType<typeof useRoundWrites>;
  why: string | null;
  closed: boolean;
  onDraw: () => void;
}) {
  const { t } = useI18n();
  const label =
    state.state === 'drawn' ? 'organizer.pools.rounds.drawAgain' : 'organizer.pools.rounds.draw';
  return (
    <>
      <button
        type="button"
        onClick={onDraw}
        disabled={closed || why !== null}
        className="w-full rounded-lg bg-accent px-5 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
      >
        {t(label, { round: state.round })}
      </button>
      {why && <p className="text-xs font-medium text-warning">{why}</p>}
      <RegenerateConfirms
        askOverwrite={false}
        foughtAtStake={writes.foughtAtStake}
        onCancel={writes.cancel}
        onOverwrite={writes.cancel}
        onDiscard={writes.discard}
      />
    </>
  );
}

/** "Delete round 2", and its confirm. */
function DeleteRound({
  round,
  writes,
  closed,
}: {
  round: number;
  writes: ReturnType<typeof useRoundWrites>;
  closed: boolean;
}) {
  const { t } = useI18n();
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setDeleting(true)}
        disabled={closed}
        className="w-full rounded-lg border border-danger/30 bg-danger/10 px-4 py-2 text-sm font-semibold text-danger hover:bg-danger/20 disabled:opacity-50"
      >
        {t('organizer.pools.rounds.deleteRound', { round })}
      </button>
      <ConfirmDialog
        open={deleting}
        title={t('organizer.pools.rounds.deleteRoundTitle', { round })}
        description={t('organizer.pools.rounds.deleteRoundBody')}
        confirmLabel={t('organizer.pools.rounds.deleteRound', { round })}
        cancelLabel={t('actions.cancel')}
        danger
        busy={writes.busy}
        onCancel={() => setDeleting(false)}
        onConfirm={() => {
          setDeleting(false);
          void writes.remove();
        }}
      />
    </>
  );
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** Why "Draw" waits: the round before is not over, or a tie has no pick yet; null: it can draw. */
function drawWaits(
  state: PoolRoundState,
  ties: PoolRoundState['ties'],
  pick: readonly string[],
  t: Translate,
): string | null {
  if ((state.boutsLeftBefore ?? 0) > 0) {
    return t('organizer.pools.rounds.notOver', { before: state.round - 1 });
  }
  if (!tiesPicked(ties, pick)) return t('organizer.pools.rounds.tieWaits');
  return null;
}

/** Literal keys: the i18n sweep reads a whole dotted string only. */
const STATE_LINE: Record<PoolRoundState['state'], string> = {
  missing: 'organizer.pools.rounds.missing',
  prepared: 'organizer.pools.rounds.prepared',
  drawn: 'organizer.pools.rounds.drawn',
};

/** "Round 2 is prepared", the bouts left in the round before, who goes on and how many Pools. */
function RoundStatus({ state }: { state: PoolRoundState }) {
  const { t } = useI18n();
  const left = state.boutsLeftBefore ?? 0;
  const values = { round: state.round, before: state.round - 1, count: left };
  return (
    <div className="space-y-1 text-sm">
      <p className="font-semibold text-foreground">{t(STATE_LINE[state.state], values)}</p>
      {left > 0 && (
        <p className="text-foreground-secondary">
          {t(
            left === 1 ? 'organizer.pools.rounds.waitingOne' : 'organizer.pools.rounds.waitingMany',
            values,
          )}
        </p>
      )}
      <p className="text-muted">
        {t('organizer.pools.rounds.plan', { fighters: state.fighters, pools: state.pools })}
      </p>
    </div>
  );
}

/** A number of Pools or a Pool size, then "Prepare round 2" (again, on a prepared round). */
function SizeFields({
  size,
  onChange,
  onPrepare,
  again,
  round,
  tiered,
  closed,
}: {
  size: RoundSize;
  onChange: (size: RoundSize) => void;
  onPrepare: () => void;
  again: boolean;
  round: number;
  /** A round with levels: the Lower Pools are sized too (S2 part 3). */
  tiered: boolean;
  closed: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2 border-t border-border pt-4">
      <PoolSizes size={size} onChange={onChange} tiered={tiered} />
      <p className="text-xs text-muted">{t('organizer.pools.rounds.sizeHelp')}</p>
      <button
        type="button"
        onClick={onPrepare}
        disabled={closed}
        className="w-full rounded-lg border border-border bg-surface px-4 py-2 text-sm font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50"
      >
        {t(again ? 'organizer.pools.rounds.prepareAgain' : 'organizer.pools.rounds.prepare', {
          round,
        })}
      </button>
    </div>
  );
}

/** The number of Pools and their size; with levels, the Lower Pools' too (S2 part 3). */
function PoolSizes({
  size,
  onChange,
  tiered,
}: {
  size: RoundSize;
  onChange: (size: RoundSize) => void;
  tiered: boolean;
}) {
  const { t } = useI18n();
  const upper = (key: 'poolCount' | 'targetSize') => (typed: string) =>
    onChange({ ...size, [key]: typed });
  const lower = (key: 'poolCount' | 'targetSize') => (typed: string) =>
    onChange({ ...size, lower: { ...size.lower, [key]: typed } });
  return (
    <>
      <SizeField
        value={size.poolCount}
        label={t('organizer.pools.rounds.poolCount')}
        min={1}
        onType={upper('poolCount')}
      />
      <SizeField
        value={size.targetSize}
        label={t('organizer.pools.rounds.poolSize')}
        {...SIZE_BOUNDS}
        onType={upper('targetSize')}
      />
      {tiered && (
        <>
          <SizeField
            value={size.lower.poolCount}
            label={t('organizer.pools.rounds.lowerPoolCount')}
            min={1}
            onType={lower('poolCount')}
          />
          <SizeField
            value={size.lower.targetSize}
            label={t('organizer.pools.rounds.lowerPoolSize')}
            {...SIZE_BOUNDS}
            onType={lower('targetSize')}
          />
        </>
      )}
    </>
  );
}

function SizeField({
  value,
  label,
  min,
  max,
  onType,
}: {
  value: string;
  label: string;
  min: number;
  max?: number;
  onType: (typed: string) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-2 text-sm text-foreground-secondary">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onType(e.target.value)}
        className="w-20 rounded-md border border-border px-2 py-1 text-sm"
      />
    </label>
  );
}

/** "New Pools (•) Balanced ( ) By strength", and the two boxes that keep Fighters apart. */
function ChoiceFields({
  choices,
  onChange,
}: {
  choices: DrawChoices;
  onChange: (choices: DrawChoices) => void;
}) {
  const { t } = useI18n();
  const name = useId();
  const ways: Array<[DrawChoices['how'], string]> = [
    ['balanced', t('organizer.pools.rounds.balanced')],
    ['by-strength', t('organizer.pools.rounds.byStrength')],
  ];
  const box = (key: 'keepMetApart' | 'keepClubsApart', label: string) => (
    <label className="flex items-center justify-between gap-2 text-sm text-foreground-secondary">
      {label}
      <input
        type="checkbox"
        checked={choices[key]}
        onChange={(e) => onChange({ ...choices, [key]: e.target.checked })}
      />
    </label>
  );
  return (
    <fieldset className="space-y-2 border-t border-border pt-4">
      <legend className="text-xs font-semibold uppercase tracking-wider text-muted">
        {t('organizer.pools.rounds.how')}
      </legend>
      {ways.map(([how, label]) => (
        <label key={how} className="flex items-center gap-2 text-sm text-foreground">
          <input
            type="radio"
            name={name}
            checked={choices.how === how}
            onChange={() => onChange({ ...choices, how })}
            className="accent-accent"
          />
          {label}
        </label>
      ))}
      {box('keepMetApart', t('organizer.pools.rounds.keepMetApart'))}
      {box('keepClubsApart', t('organizer.pools.rounds.keepClubsApart'))}
    </fieldset>
  );
}
