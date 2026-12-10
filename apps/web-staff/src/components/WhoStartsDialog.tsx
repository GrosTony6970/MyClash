'use client';

import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Modal } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import type { FighterPicker } from '../hooks/useFighterPicker';
import { NO_FIGHTER, lossAllowed } from '../lib/duel-picker';
import { entryMarkOf, type EntryMark } from '../lib/entry-mark';
import {
  pickerEntryLabel,
  reserveMark,
  type PickerCorner,
  type PickerEntry,
  type SideQuestion,
  type WhoStartsQuestion,
} from '../lib/fighter-picker';
import { WeaponMark } from './WeaponMark';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The dialog's title: "Who starts?", "Who starts round 2?", "Who fights? Duel 2 of 3", "Who fights
 * the extra duel?", "Change fighter · Lyon", "Wrong Fighter · Lyon · duel 2", or "Wrong Fighter ·
 * Lyon · extra duel".
 */
function titleOf(question: WhoStartsQuestion | null, t: Translate): string {
  const occasion = question?.occasion;
  if (occasion?.kind === 'duel') {
    if (occasion.duel > occasion.rounds) return t('pad.duel.whoFightsExtra');
    return t('pad.duel.whoFights', { n: occasion.duel, total: occasion.rounds });
  }
  if (question?.occasion.kind === 'wrong') {
    const { teamName } = question.sides[0];
    const { duel, rounds } = question.occasion;
    if (duel > rounds) return t('pad.duel.wrongFighterExtraTitle', { team: teamName });
    return t('pad.duel.wrongFighterTitle', { team: teamName, n: duel });
  }
  if (question?.occasion.kind === 'round') {
    return t('pad.whoStarts.titleRound', { round: question.occasion.round });
  }
  if (question?.occasion.kind === 'change') {
    return t('pad.changeFighter.title', { team: question.sides[0].teamName });
  }
  return t('pad.whoStarts.title');
}

/**
 * Gives the focus back to the button that opened the dialog once Confirm's writes end (F1 review,
 * Minor 1). Confirm closes the dialog and makes the clock buttons busy in one render, so the trap
 * gives the focus back to a disabled Start, which cannot take it, and a keyboard user lands on the
 * page. When the writes end, the Start (now Pause) is live again: it takes the focus, unless the
 * focus went somewhere else meanwhile. After Cancel, or when the opener stays live (the round
 * break's button, "Change fighter"), the trap has already given it back and this does nothing.
 */
export function useFocusBackAfterPress(open: boolean, pressing: boolean) {
  const opener = useRef<HTMLElement | null>(null);
  // A layout effect: it runs before the trap (a passive effect) moves the focus into the dialog.
  useLayoutEffect(() => {
    if (open) opener.current = document.activeElement as HTMLElement | null;
  }, [open]);
  useEffect(() => {
    if (open || pressing) return;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (lost && opener.current?.isConnected) opener.current.focus();
    opener.current = null;
  }, [open, pressing]);
}

/**
 * The fighter picker (slice 2b, calls 7 and 8): "Who starts?" asks both named sides at once, at the
 * Start of a team bout and at each "Start round N"; "Change fighter" asks its one side at a halt,
 * and so does "Wrong Fighter" on a series of duels (ruling 1309). The logic is `useFighterPicker`;
 * this draws it.
 *
 * It is the shared `Modal`, so the Space bar leaves the clock alone while it is up (`MatchView`).
 * At a round break it opens over the break's screen; Cancel goes back to it. Cancel comes FIRST
 * in the footer, as on the pad's other questions. Confirm stays off until each team has a pick.
 */
export function WhoStartsDialog({ picker }: { picker: FighterPicker }) {
  const { t } = useI18n();
  const { question } = picker;
  useFocusBackAfterPress(question !== null, picker.pressing);
  const title = titleOf(question, t);
  const kind = question?.occasion.kind;
  const waiting =
    kind === 'change' || kind === 'wrong'
      ? t('pad.changeFighter.pick')
      : t(kind === 'duel' ? 'pad.duel.pickEach' : 'pad.whoStarts.pickEach');
  return (
    <Modal
      open={question !== null}
      onClose={picker.cancel}
      title={title}
      footer={<Footer picker={picker} />}
    >
      <div className="flex flex-col gap-4">
        {/* "Wrong Fighter" says who it lists: who has not fought (ruling 1243), any member in the
            extra duel (ruling 1308). */}
        {question?.occasion.kind === 'wrong' && (
          <p className="text-sm text-foreground-secondary">
            {t(
              question.occasion.duel > question.occasion.rounds
                ? 'pad.duel.wrongFighterExtraHelp'
                : 'pad.duel.wrongFighterHelp',
            )}
          </p>
        )}
        {question?.sides.map((side) => (
          <SideList
            key={side.corner}
            side={side}
            chosen={picker.picks[side.corner] ?? null}
            onPick={(key) => picker.pick(side.corner, key)}
            noFighter={kind === 'duel' ? noFighterToggleOf(picker, side) : undefined}
          />
        ))}
        {kind === 'duel' && <NobodyButton picker={picker} />}
        {!picker.ready && (
          <p role="status" className="text-sm text-foreground-secondary">
            {waiting}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Cancel, then Confirm, which stays off until each team has a pick. */
function Footer({ picker }: { picker: FighterPicker }) {
  const { t } = useI18n();
  return (
    <>
      <button
        type="button"
        onClick={picker.cancel}
        className="min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground-secondary hover:bg-border"
      >
        {t('common.cancel')}
      </button>
      <button
        type="button"
        data-testid="who-starts-confirm"
        disabled={!picker.ready}
        onClick={() => void picker.confirm()}
        className="min-h-[44px] rounded-lg bg-accent px-4 py-2 text-sm font-bold text-accent-foreground hover:bg-accent-hover disabled:opacity-40"
      >
        {t('pad.whoStarts.confirm')}
      </button>
    </>
  );
}

/** The look of a toggle answer of "Who fights?": the strong chip once it is the answer. */
const toggleLook = (on: boolean) =>
  `flex min-h-[48px] w-full items-center rounded-lg border-2 px-4 py-2 text-left text-sm font-bold touch-manipulation disabled:opacity-40 ${on ? 'border-strong bg-strong text-strong-foreground' : 'border-border bg-surface text-foreground-secondary hover:bg-background'}`;

/** A side's "Duel lost: no Fighter" answer (B4; Q2). */
interface NoFighter {
  picked: boolean;
  /** Off where both teams answering it would end a duel nobody may (call 31: `lossAllowed`). */
  disabled: boolean;
  onPick: () => void;
}

/** The toggle of a side's "Duel lost: no Fighter" (the lib's `noFighterOf` says if it answered). */
function noFighterToggleOf(picker: FighterPicker, side: SideQuestion): NoFighter {
  const { question, picks } = picker;
  const answered = { ...picks, [side.corner]: NO_FIGHTER };
  return {
    picked: picks[side.corner] === NO_FIGHTER,
    disabled: question !== null && !lossAllowed(question, answered),
    onPick: () => picker.pick(side.corner, NO_FIGHTER),
  };
}

/**
 * "Nobody for either team: drawn duel" (ruling 1310): both sides answer "Duel lost: no Fighter".
 * Only where both are asked and nobody may end the duel (`lossAllowed`): every regular duel, and
 * the extra duel where its chain allows a level end (call 31).
 */
function NobodyButton({ picker }: { picker: FighterPicker }) {
  const { t } = useI18n();
  const { question, picks } = picker;
  const both = { red: NO_FIGHTER, blue: NO_FIGHTER };
  if (question === null || question.sides.length !== 2 || !lossAllowed(question, both)) {
    return null;
  }
  const pressed = question.sides.every((side) => picks[side.corner] === NO_FIGHTER);
  const pickBoth = () => {
    picker.pick('red', NO_FIGHTER);
    picker.pick('blue', NO_FIGHTER);
  };
  return (
    <button type="button" aria-pressed={pressed} onClick={pickBoth} className={toggleLook(pressed)}>
      {t('pad.duel.bothMissing')}
    </button>
  );
}

/**
 * One team's list: its seats, then its Reserves. The pick is the strong chip (DESIGN.md). In a duel
 * only (`noFighter`), the side's "Duel lost: no Fighter" under the list.
 */
export function SideList({
  side,
  chosen,
  onPick,
  noFighter,
}: {
  side: SideQuestion;
  chosen: string | null;
  onPick: (key: string) => void;
  noFighter?: NoFighter;
}) {
  const nameId = useId();
  // One pick per team: a radio group named by the team, the ARIA radio pattern. The group is one
  // Tab stop (the pick, else the first entry that may be picked); an arrow key moves to the next entry and picks it;
  // Space or Enter picks the entry in focus. A member who fought another duel (ruling 1243) is
  // listed but never picked: a tap or Enter on her does nothing, and the arrows pass over her.
  const free = side.entries.map((entry) => side.fought?.[entry.key] === undefined);
  const tabbable = side.entries.filter((_, at) => free[at]);
  const stop = tabbable.some((entry) => entry.key === chosen) ? chosen : tabbable[0]?.key;
  const onArrow = (event: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const to = freeTarget(event.key, at, free);
    const next = to === null ? undefined : side.entries[to];
    if (to === null || !next) return;
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[to]?.focus();
    onPick(next.key);
  };
  return (
    <div data-testid="fighter-picker-side" data-corner={side.corner}>
      <p id={nameId} className="mb-2 text-sm font-bold uppercase tracking-wide text-foreground">
        {side.teamName}
      </p>
      <div role="radiogroup" aria-labelledby={nameId} className="flex flex-col gap-2">
        {side.entries.map((entry, at) => (
          <EntryButton
            key={entry.key}
            entry={entry}
            mark={entryMarkOf(side, entry)}
            fought={side.fought?.[entry.key] ?? null}
            selected={entry.key === chosen}
            tabStop={entry.key === stop}
            onPick={() => onPick(entry.key)}
            onKeyDown={(event) => onArrow(event, at)}
          />
        ))}
      </div>
      {noFighter && <NoFighterButton corner={side.corner} nameId={nameId} {...noFighter} />}
    </div>
  );
}

/** A side's "Duel lost: no Fighter", under its list; described by the team's name (`nameId`). */
function NoFighterButton({
  corner,
  nameId,
  picked,
  disabled,
  onPick,
}: NoFighter & { corner: PickerCorner; nameId: string }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      data-testid="no-fighter"
      data-corner={corner}
      aria-pressed={picked}
      aria-describedby={nameId}
      disabled={disabled}
      onClick={onPick}
      className={`mt-2 ${toggleLook(picked)}`}
    >
      {t('pad.duel.noFighter')}
    </button>
  );
}

/**
 * The entry an arrow key moves to in a list of `count` (the ARIA radio pattern): down or right to
 * the next, up or left to the one before, round from the last to the first. Null for another key.
 */
export function arrowTarget(key: string, at: number, count: number): number | null {
  if (key === 'ArrowDown' || key === 'ArrowRight') return (at + 1) % count;
  if (key === 'ArrowUp' || key === 'ArrowLeft') return (at - 1 + count) % count;
  return null;
}

/**
 * The entry an arrow key moves to (`arrowTarget`), passing over each entry not `free` (a member
 * who fought another duel). Null for another key, or when no other entry is free.
 */
export function freeTarget(key: string, at: number, free: readonly boolean[]): number | null {
  const count = free.length;
  let to = arrowTarget(key, at, count);
  for (let tries = 1; to !== null && !free[to] && tries < count; tries += 1) {
    to = arrowTarget(key, to, count);
  }
  return to !== null && free[to] ? to : null;
}

function EntryButton({
  entry,
  mark,
  fought,
  selected,
  tabStop,
  onPick,
  onKeyDown,
}: {
  entry: PickerEntry;
  /** The number the entry goes on as, and its label (`entryMarkOf`). */
  mark: EntryMark;
  /** The duel this member fought, or null: one who fought is shown so, and cannot be picked. */
  fought: number | null;
  selected: boolean;
  tabStop: boolean;
  onPick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-disabled={fought !== null || undefined}
      tabIndex={tabStop ? 0 : -1}
      data-testid="who-starts-entry"
      onClick={fought === null ? onPick : undefined}
      onKeyDown={onKeyDown}
      className={[
        'flex min-h-[48px] w-full items-center gap-3 rounded-lg border-2 px-4 py-2 text-left touch-manipulation',
        selected
          ? 'border-strong bg-strong text-strong-foreground'
          : fought !== null
            ? 'cursor-not-allowed border-border bg-surface text-foreground-secondary'
            : 'border-border bg-surface text-foreground hover:bg-background',
      ].join(' ')}
    >
      {entry.seat !== null && <span className="w-6 font-mono font-bold">{entry.seat}</span>}
      <span className="font-bold">{pickerEntryLabel(entry, t)}</span>
      <EntryMarks entry={entry} mark={mark} fought={fought} selected={selected} />
    </button>
  );
}

/**
 * The marks after an entry's name: a Reserve's number ("goes on as number 1") or "fought duel N",
 * then the label of the number it goes on as (slice 7c; `WeaponMark`).
 */
function EntryMarks({
  entry,
  mark,
  fought,
  selected,
}: {
  entry: PickerEntry;
  mark: EntryMark;
  fought: number | null;
  selected: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      {(entry.seat === null || fought !== null) && (
        <span className={selected ? 'text-sm' : 'text-sm text-foreground-secondary'}>
          {fought !== null ? t('pad.duel.fought', { n: fought }) : reserveMark(mark.number, t)}
        </span>
      )}
      <WeaponMark weapon={mark.weapon} column={mark.column} selected={selected} />
    </>
  );
}
