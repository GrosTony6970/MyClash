'use client';

import { useEffect, useId, useState } from 'react';
import { Modal } from '@myclash/ui';
import { onPisteLabel } from '@myclash/ui/on-piste';
import { useI18n } from '@myclash/next-i18n/client';
import type { BoutTeam, DeclaredPlace } from '@myclash/types/lineups';
import type { MatchInfo } from './MatchView';
import { WeaponMark } from './WeaponMark';
import { blindApplies } from '../lib/blind-orders';
import { weaponMarkOf } from '../lib/entry-mark';
import type { BlindOrders, BlindSide, EntryPlace } from '../hooks/useBlindOrders';
import { useStepGuard } from '../hooks/use-step-guard';

type Translate = Parameters<typeof onPisteLabel>[1];

const QUIET =
  'min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground-secondary hover:bg-border disabled:opacity-40';
const LIVE =
  'min-h-[44px] rounded-lg bg-accent px-4 py-2 text-sm font-bold text-accent-foreground hover:bg-accent-hover disabled:opacity-40';
const MOVE =
  'min-h-[44px] min-w-[44px] rounded-lg border-2 border-border bg-surface text-lg font-bold text-foreground hover:bg-border aria-disabled:opacity-40 touch-manipulation';

/** A member's words: the name, or "Fighter 3" for an empty seat (`onPisteLabel`, the one owner). */
const labelOf = (place: EntryPlace, name: string | null, t: Translate) =>
  onPisteLabel({ position: place.position, teamSlotId: place.teamSlotId, name, removed: false }, t);

const nameIn = (team: BoutTeam, teamSlotId: string | null) =>
  team.members.find((member) => member.teamSlotId === teamSlotId)?.name ?? null;

/** A team's numbers 1..size in the Slot order, each with its holder (none: an empty seat). */
const slotOrder = (team: BoutTeam): EntryPlace[] =>
  Array.from({ length: team.size }, (_, at) => ({
    position: at + 1,
    teamSlotId: team.members.find((member) => member.position === at + 1)?.teamSlotId ?? null,
  }));

/** The title: the colour and the team of the step's list; "Declared orders" on the reveal. */
function titleOf(blind: BlindOrders, t: Translate): string {
  const { shown, side } = blind;
  if (shown?.step === 'reveal' || !side) return t('pad.blind.revealTitle');
  const key = side.corner === 'red' ? 'pad.blind.firstTitle' : 'pad.blind.secondTitle';
  return t(key, { team: side.teamName });
}

/**
 * The blind entry of both Orders and their reveal (slice 5, Calls 14-16): `useBlindOrders` reads
 * and writes; this draws. It is the shared `Modal`, so the Space bar leaves the clock alone behind
 * it (`MatchView`). An entry step lists ONE team, the one being entered; the hidden step is one
 * sentence: nothing of the first Order is rendered once it is confirmed, not even hidden, and no
 * attribute or key holds a name or a row of it (the lines are keyed by number).
 */
export function BlindOrderDialog({ blind }: { blind: BlindOrders }) {
  const { t } = useI18n();
  const formId = useId();
  const { shown, side } = blind;
  const entering = shown?.step === 'first' || shown?.step === 'second';
  useStepFocus(shown?.step);
  // The footer is keyed by step: no button is the node the next step draws at its place, and each
  // step arms its buttons again (`useStepGuard`). React draws a tap's step at once, so a reused node
  // took the submit's own activation: one Enter on "Next" also confirmed the second Order unseen.
  // A new pair on the reveal is a new step too: its "Start" waits again.
  const stepKey = `${shown?.step}-${shown?.pair?.clientUuid ?? ''}`;
  return (
    <Modal
      open={shown !== null}
      onClose={blind.close}
      busy={blind.busy}
      size="lg"
      title={titleOf(blind, t)}
      footer={<Footer key={stepKey} blind={blind} formId={formId} />}
    >
      {entering && side && (
        <OrderEntry
          key={`${shown.step}-${side.teamId}`}
          side={side}
          formId={formId}
          onConfirm={blind.confirm}
        />
      )}
      {shown?.step === 'hidden' && side && (
        <p className="text-lg font-bold text-foreground">
          {t('pad.blind.hidden', { team: side.teamName })}
        </p>
      )}
      {shown?.step === 'reveal' && shown.pair && <Reveal blind={blind} />}
    </Modal>
  );
}

/**
 * Close first; then "Start without orders" (a Start only), or "Enter again"; then the step's own
 * action. Every button but Close ignores a tap too soon after its step appears (`useStepGuard`):
 * a double tap on "Enter again" would land on red's "Start without orders" (fix-wave 1 M3).
 */
function Footer({ blind, formId }: { blind: BlindOrders; formId: string }) {
  const { t } = useI18n();
  const guard = useStepGuard();
  const { shown, busy } = blind;
  const step = shown?.step;
  const button = (label: string, onClick: () => unknown, testId: string, guarded = true) => (
    <button
      type="button"
      data-testid={testId}
      disabled={busy}
      {...(guarded ? guard(onClick) : { onClick: () => void onClick() })}
      className={QUIET}
    >
      {label}
    </button>
  );
  return (
    <>
      {button(t('pad.blind.close'), blind.close, 'blind-close', false)}
      {step !== 'reveal' &&
        blind.byStart &&
        button(t('pad.blind.startWithout'), blind.startWithout, 'blind-start-without')}
      {step === 'reveal' &&
        shown?.again &&
        button(t('pad.blind.enterAgain'), blind.enterAgain, 'blind-enter-again')}
      <MainAction blind={blind} formId={formId} guard={guard} />
    </>
  );
}

/** The step's own action: Confirm, "Next", or the reveal's "Start" (opened by a Start only). */
function MainAction({
  blind,
  formId,
  guard,
}: {
  blind: BlindOrders;
  formId: string;
  guard: ReturnType<typeof useStepGuard>;
}) {
  const { t } = useI18n();
  const step = blind.shown?.step;
  const entry = step === 'first' || step === 'second';
  const action = entry
    ? { label: t('pad.blind.confirm'), act: null, testId: 'blind-confirm' }
    : step === 'hidden'
      ? { label: t('pad.blind.next'), act: blind.next, testId: 'blind-next' }
      : step === 'reveal' && blind.byStart
        ? { label: t('pad.blind.start'), act: blind.start, testId: 'blind-start' }
        : null;
  if (!action) return null;
  return (
    <button
      type={entry ? 'submit' : 'button'}
      form={entry ? formId : undefined}
      data-testid={action.testId}
      disabled={blind.busy}
      {...guard(action.act)}
      className={LIVE}
    >
      {action.label}
    </button>
  );
}

/**
 * Each step's first control takes the focus as the step opens (after the trap's first focus): the
 * first line of an entry, "Next" on the hidden step, "Start" (or "Close") on the reveal. The node
 * that had it is gone with its step.
 */
function useStepFocus(step: string | undefined) {
  useEffect(() => {
    if (!step) return;
    const first = (selector: string) => document.querySelector<HTMLElement>(selector);
    const target =
      step === 'hidden'
        ? first('[data-testid="blind-next"]')
        : step === 'reveal'
          ? (first('[data-testid="blind-start"]') ?? first('[data-testid="blind-close"]'))
          : first('[data-blind-entry] select');
    target?.focus();
  }, [step]);
}

/**
 * One team's Order being entered (Call 14): its numbers in the declared order, each line with up
 * and down buttons and a choice of member (the number's Slot holder, or a Reserve; each Reserve on
 * one line at most). Confirm is always possible: the list is always a whole Order. The list lives
 * here, and goes when this unmounts at Confirm (Call 15).
 */
function OrderEntry({
  side,
  formId,
  onConfirm,
}: {
  side: BlindSide;
  formId: string;
  onConfirm: (places: readonly EntryPlace[]) => Promise<void>;
}) {
  const [places, setPlaces] = useState(() => slotOrder(side.team));
  const move = (at: number, by: -1 | 1) => {
    const to = at + by;
    if (to < 0 || to >= places.length) return;
    const next = [...places];
    [next[at], next[to]] = [next[to]!, next[at]!];
    setPlaces(next);
  };
  const pick = (position: number, teamSlotId: string | null) =>
    setPlaces(
      places.map((place) => (place.position === position ? { ...place, teamSlotId } : place)),
    );
  return (
    <form
      id={formId}
      data-blind-entry
      onSubmit={(event) => {
        event.preventDefault();
        void onConfirm(places);
      }}
    >
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops the role of a list with no markers */}
      <ol role="list" className="flex flex-col gap-2">
        {places.map((place, at) => (
          <PlaceLine
            key={place.position}
            place={place}
            side={side}
            taken={places.map((one) => one.teamSlotId)}
            first={at === 0}
            last={at === places.length - 1}
            onMove={(by) => move(at, by)}
            onPick={(teamSlotId) => pick(place.position, teamSlotId)}
          />
        ))}
      </ol>
    </form>
  );
}

function PlaceLine({
  place,
  side,
  taken,
  first,
  last,
  onMove,
  onPick,
}: {
  place: EntryPlace;
  side: BlindSide;
  taken: readonly (string | null)[];
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
  onPick: (teamSlotId: string | null) => void;
}) {
  const { t } = useI18n();
  const name = labelOf(place, nameIn(side.team, place.teamSlotId), t);
  // `aria-disabled`, not `disabled`: the button that moved to the top keeps the focus.
  const moveButton = (by: -1 | 1, off: boolean) => (
    <button
      type="button"
      aria-disabled={off}
      aria-label={t(by === -1 ? 'pad.blind.moveUp' : 'pad.blind.moveDown', { name })}
      onClick={() => !off && onMove(by)}
      className={MOVE}
    >
      <span aria-hidden>{by === -1 ? '↑' : '↓'}</span>
    </button>
  );
  return (
    <li className="flex items-center gap-2 rounded-lg border-2 border-border bg-surface px-3 py-2 text-foreground">
      <span className="w-28 shrink-0 font-bold">
        {t('pad.blind.number', { position: place.position })}
      </span>
      <WeaponMark {...weaponMarkOf(side.weapons, place.position)} />
      <MemberSelect place={place} team={side.team} taken={taken} onPick={onPick} t={t} />
      {moveButton(-1, first)}
      {moveButton(1, last)}
    </li>
  );
}

/** Who fights as this number: its Slot holder, or a Reserve not on another line. */
function MemberSelect({
  place,
  team,
  taken,
  onPick,
  t,
}: {
  place: EntryPlace;
  team: BoutTeam;
  taken: readonly (string | null)[];
  onPick: (teamSlotId: string | null) => void;
  t: Translate;
}) {
  const holder = team.members.find((member) => member.position === place.position) ?? null;
  const reserves = team.members.filter(
    (member) =>
      member.position === null &&
      (member.teamSlotId === place.teamSlotId || !taken.includes(member.teamSlotId)),
  );
  const holderSeat = { position: place.position, teamSlotId: holder?.teamSlotId ?? null };
  return (
    <select
      aria-label={t('pad.blind.who', { position: place.position })}
      value={place.teamSlotId ?? ''}
      onChange={(event) => onPick(event.target.value === '' ? null : event.target.value)}
      className="min-h-[44px] min-w-0 flex-1 rounded-lg border-2 border-border bg-surface px-2 font-bold text-foreground"
    >
      <option value={holder?.teamSlotId ?? ''}>
        {labelOf(holderSeat, holder?.name ?? null, t)}
      </option>
      {reserves.map((member) => (
        <option key={member.teamSlotId} value={member.teamSlotId}>
          {member.name}
        </option>
      ))}
    </select>
  );
}

/** The two Orders side by side, large: each team's places in order, each with its number. */
function Reveal({ blind }: { blind: BlindOrders }) {
  const { t } = useI18n();
  const teams = blind.sides.flatMap((side) => {
    const order = blind.shown?.pair?.teams.find((team) => team.teamId === side.teamId);
    return order ? [{ side, places: order.places }] : [];
  });
  return (
    <div className="grid grid-cols-2 gap-4" data-testid="blind-reveal">
      {teams.map(({ side, places }) => (
        <RevealList key={side.corner} side={side} places={places} t={t} />
      ))}
    </div>
  );
}

function RevealList({
  side,
  places,
  t,
}: {
  side: BlindSide;
  places: readonly DeclaredPlace[];
  t: Translate;
}) {
  const nameId = useId();
  return (
    <section aria-labelledby={nameId}>
      <h3 id={nameId} className="mb-2 text-sm font-bold uppercase tracking-wide text-foreground">
        {side.teamName}
      </h3>
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops the role of a list with no markers */}
      <ol role="list" className="flex flex-col gap-2">
        {places.map((place) => (
          <li
            key={place.position}
            className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border-2 border-border bg-surface px-3 py-2"
          >
            <span className="min-w-0 break-words text-2xl font-bold text-foreground">
              {onPisteLabel(place, t)}
            </span>
            <span className="ml-auto flex flex-col text-sm text-foreground-secondary">
              {t('pad.blind.number', { position: place.position })}
              <WeaponMark {...weaponMarkOf(side.weapons, place.position)} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * "Enter the orders", then "Orders" once a draft or a pair is on this tablet (ruling 1253): on a
 * bout not started, blind (`blindApplies`) or holding a pair. It opens the dialog with no Start:
 * the reveal says "Close", and "Start without orders" is not offered.
 */
export function BlindOrdersButton({
  blind,
  match,
  scheduled,
}: {
  blind: BlindOrders;
  match: MatchInfo;
  scheduled: boolean;
}) {
  const { t } = useI18n();
  if (!scheduled || (!blindApplies(match) && blind.pair === null)) return null;
  return (
    <div className="mx-4 mt-3 flex justify-center">
      <button
        type="button"
        data-testid="blind-orders-button"
        onClick={() => blind.open()}
        className="min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground hover:bg-border touch-manipulation"
      >
        {blind.begun ? t('pad.blind.orders') : t('pad.blind.enterOrders')}
      </button>
    </div>
  );
}
