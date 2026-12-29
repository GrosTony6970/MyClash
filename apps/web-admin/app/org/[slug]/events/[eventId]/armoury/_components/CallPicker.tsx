'use client';

import { useState } from 'react';
import { Button, ConfirmDialog } from '@myclash/ui';
import type { PickerBout } from '../proposed-bouts';
import { countWords, type Translate } from '../armoury-words';

/**
 * Step 1 of a call (spec "An Armoury call"): the bouts that go to the armoury together, each Pool's
 * next bout ticked; the count line, and a warning when the Fighters outnumber the weapons (some
 * will have none, spec call 7). A bout already in a call says "has weapons", and starting with it
 * asks first: the call takes it from the other one (`replace`).
 */
export function CallPicker({
  bouts,
  partial,
  weapons,
  inCall,
  onStart,
  t,
}: {
  bouts: readonly PickerBout[];
  /** Some bouts could not be read: an empty list is then not "none". */
  partial: boolean;
  /** The weapons of the stock: the rack before any roll. */
  weapons: number;
  inCall: ReadonlySet<string>;
  onStart: (matchIds: string[], replace: boolean) => void;
  t: Translate;
}) {
  const { ticked, toggle } = useTicked(bouts);
  const chosen = bouts.filter((b) => ticked.has(b.matchId));
  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <h2 className="mb-1 text-lg font-semibold text-foreground">
        {t('organizer.armoury.picker.title')}
      </h2>
      <PickerCounts chosen={chosen} weapons={weapons} t={t} />
      {bouts.length === 0 && !partial && (
        <p className="mt-4 text-sm text-muted">{t('organizer.armoury.picker.none')}</p>
      )}
      <ul className="mt-4 flex flex-col gap-2">
        {bouts.map((bout) => (
          <PickerRow
            key={bout.matchId}
            bout={bout}
            ticked={ticked.has(bout.matchId)}
            inCall={inCall.has(bout.matchId)}
            onToggle={() => toggle(bout.matchId)}
            t={t}
          />
        ))}
      </ul>
      <StartButton chosen={chosen} inCall={inCall} onStart={onStart} t={t} />
    </section>
  );
}

/** The ticked bouts: at first the ones the list proposes. */
function useTicked(bouts: readonly PickerBout[]) {
  const [ticked, setTicked] = useState(
    () => new Set(bouts.filter((b) => b.ticked).map((b) => b.matchId)),
  );
  const toggle = (matchId: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (!next.delete(matchId)) next.add(matchId);
      return next;
    });
  return { ticked, toggle };
}

/** One bout: "LSW-P1-M1 · Lyon A – Dijon B", and "has weapons" when a call holds it. */
function PickerRow(props: {
  bout: PickerBout;
  ticked: boolean;
  inCall: boolean;
  onToggle: () => void;
  t: Translate;
}) {
  const { bout, t } = props;
  return (
    <li>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={props.ticked}
          onChange={props.onToggle}
          className="rounded"
        />
        {t('organizer.armoury.picker.bout', { code: bout.code, red: bout.red, blue: bout.blue })}
        {props.inCall && (
          <span className="text-xs text-muted">{t('organizer.armoury.picker.hasWeapons')}</span>
        )}
      </label>
    </li>
  );
}

/** "3 bouts, 18 Fighters, 13 weapons on the rack", and "…: 5 will have none" when short. */
function PickerCounts({
  chosen,
  weapons,
  t,
}: {
  chosen: readonly PickerBout[];
  weapons: number;
  t: Translate;
}) {
  const fighters = chosen.reduce((sum, b) => sum + b.fighters, 0);
  const words = {
    bouts: countWords(
      t,
      chosen.length,
      'organizer.armoury.picker.boutsOne',
      'organizer.armoury.picker.bouts',
    ),
    fighters: countWords(
      t,
      fighters,
      'organizer.armoury.picker.fightersOne',
      'organizer.armoury.picker.fighters',
    ),
    weapons: countWords(
      t,
      weapons,
      'organizer.armoury.picker.weaponsOne',
      'organizer.armoury.picker.weapons',
    ),
  };
  return (
    <>
      <p data-testid="picker-count" className="text-sm text-muted">
        {t('organizer.armoury.picker.count', words)}
      </p>
      {fighters > weapons && (
        <p data-testid="picker-short" className="mt-1 text-sm text-warning">
          {t('organizer.armoury.picker.short', { ...words, n: fighters - weapons })}
        </p>
      )}
    </>
  );
}

/** "Start the call"; with a bout of another call ticked, a question first. */
function StartButton({
  chosen,
  inCall,
  onStart,
  t,
}: {
  chosen: readonly PickerBout[];
  inCall: ReadonlySet<string>;
  onStart: (matchIds: string[], replace: boolean) => void;
  t: Translate;
}) {
  const [asking, setAsking] = useState(false);
  const ids = chosen.map((b) => b.matchId);
  const takes = chosen.some((b) => inCall.has(b.matchId));
  return (
    <>
      <Button
        className="mt-4"
        disabled={ids.length === 0}
        onClick={() => (takes ? setAsking(true) : onStart(ids, false))}
      >
        {t('organizer.armoury.picker.start')}
      </Button>
      <ConfirmDialog
        open={asking}
        title={t('organizer.armoury.picker.replaceTitle')}
        description={t('organizer.armoury.picker.replaceBody')}
        confirmLabel={t('organizer.armoury.picker.start')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onStart(ids, true);
        }}
      />
    </>
  );
}
