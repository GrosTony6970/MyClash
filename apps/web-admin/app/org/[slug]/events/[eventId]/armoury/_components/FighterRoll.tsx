'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Modal, useFullscreen, type ButtonProps } from '@myclash/ui';
import {
  INITIATIVE_FACES,
  seatKey,
  type ArmouryCallView,
  type ArmouryWeapon,
  type CallRoll,
  type CallSeat,
} from '@myclash/types/armoury';
import type { Translate } from '../armoury-words';
import { fighterWords, initiativeWords, weaponFaceWords } from '../call-rows';
import { turnOf } from '../fighter-turn';
import { seatRefOf, type RollAction, type SeatRef } from '../useArmoury';
import { DICE_SPIN_MS, Dice, useReducedMotion } from './Dice';
import { usePressBusy } from './press-busy';

/** How long one face of a press shows before the next turns: the spin, then a pause to read it. */
export const FACE_STEP_MS = DICE_SPIN_MS + 600;

type Step = 'initiative' | 'weapon';

/** A press sent from the screen: whose, for what, and the highest `seq` of the view it saw. */
interface Sent {
  seat: CallSeat;
  step: Step;
  from: number;
}

/** What the screen shows: a Fighter to roll, her press out, her faces, or nobody left. */
type Screen =
  | { kind: 'ready'; seat: CallSeat; step: Step }
  | { kind: 'rolling'; sent: Sent }
  | { kind: 'rolled'; sent: Sent; rows: CallRoll[] }
  | { kind: 'done' };

/**
 * The rows a press saved: hers, of the press's kind, with a `seq` above the highest of the view it
 * was sent from. Not above `seen`: a bout deleted since takes its rolls, so `seen` (a count) can
 * fall below the highest `seq`, and her older rows would show again. Of its kind: another tablet's
 * correction of her ("Set by hand", a fix) is no face of her dice.
 */
const rowsOf = (call: ArmouryCallView, sent: Sent): CallRoll[] =>
  call.rolls
    .filter(
      (r) =>
        r.seq > sent.from &&
        r.kind === sent.step &&
        seatKey(r.matchId, r.teamId, r.number) === sent.seat.key,
    )
    .sort((a, b) => a.seq - b.seq);

/**
 * The Fighter who rolled stays until "Next", whatever the call says meanwhile; else the one
 * `turnOf` names. A press that failed shows her again, ready: the page's notices say why.
 */
function screenOf(call: ArmouryCallView, sent: Sent | null, busy: boolean): Screen {
  const rows = sent ? rowsOf(call, sent) : [];
  if (sent && rows.length > 0) return { kind: 'rolled', sent, rows };
  if (sent && busy) return { kind: 'rolling', sent };
  const turn = turnOf(call);
  return turn.step === 'done' ? { kind: 'done' } : { kind: 'ready', ...turn };
}

/**
 * "Fighter by Fighter" (spec "An Armoury call"; ruling 1409): the button, and the full screen it
 * opens, where each Fighter taps "Roll" and watches her dice. The screen fills the display through
 * `useFullscreen` (the button's tap is the gesture a browser asks for) and, if it did, leaves it
 * on "Back to the list". Nothing is kept: opened again, or after a reload, it starts on the
 * Fighter `turnOf` names (Review Focus 5). The button stays live with nothing left to roll (the
 * screen says so): the focus comes back to it when the screen closes.
 */
export function FighterRoll(props: RollProps) {
  const [open, setOpen] = useState(false);
  const fullscreen = useFullscreen();
  const trigger = useRef<HTMLButtonElement>(null);
  const entered = useRef(false);
  const show = () => {
    setOpen(true);
    entered.current = fullscreen.supported && !fullscreen.active;
    if (entered.current) fullscreen.toggle();
  };
  const hide = () => {
    setOpen(false);
    if (entered.current && fullscreen.active) fullscreen.toggle();
    entered.current = false;
  };
  return (
    <>
      <Button ref={trigger} variant="secondary" onClick={show}>
        {props.t('organizer.armoury.roll.open')}
      </Button>
      {open && <RollScreen {...props} onClose={hide} returnFocus={() => trigger.current} />}
    </>
  );
}

interface RollProps {
  call: ArmouryCallView;
  onRoll: (action: RollAction) => void;
  /** The page's notices (a refusal, "Try again"): the full screen covers the page's own. */
  notices: ReactNode;
  t: Translate;
}

/** The full screen: the Fighter, her dice, "Roll" then "Next"; "Back to the list". */
function RollScreen({
  call,
  onRoll,
  notices,
  onClose,
  returnFocus,
  t,
}: RollProps & { onClose: () => void; returnFocus: () => HTMLElement | null }) {
  const busy = usePressBusy();
  const [sent, setSent] = useState<Sent | null>(null);
  const screen = screenOf(call, sent, busy);
  const back = useRef<HTMLButtonElement>(null);
  const done = screen.kind === 'done';
  useEffect(() => {
    if (done) back.current?.focus();
  }, [done]);
  const roll = (seat: CallSeat, step: Step) => {
    setSent({ seat, step, from: Math.max(0, ...call.rolls.map((r) => r.seq)) });
    const seats: [SeatRef] = [seatRefOf(seat)];
    // Two literal kinds, so the union of actions narrows (one `{ kind: step }` would not).
    onRoll(step === 'initiative' ? { kind: 'initiative', seats } : { kind: 'weapon', seats });
  };
  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      busy={busy}
      returnFocus={returnFocus}
      title={t('organizer.armoury.roll.title')}
      footer={
        <Button ref={back} variant="secondary" onClick={onClose}>
          {t('organizer.armoury.roll.back')}
        </Button>
      }
    >
      {done ? (
        <p className="py-12 text-center text-2xl text-foreground">
          {t('organizer.armoury.roll.done')}
        </p>
      ) : (
        <ScreenBody {...{ call, screen, busy, t }} onRoll={roll} onNext={() => setSent(null)} />
      )}
      {notices}
    </Modal>
  );
}

/** A Fighter's turn: who and for what, her dice once she pressed, and the one action. */
function ScreenBody({
  call,
  screen,
  busy,
  onRoll,
  onNext,
  t,
}: {
  call: ArmouryCallView;
  screen: Exclude<Screen, { kind: 'done' }>;
  busy: boolean;
  onRoll: (seat: CallSeat, step: Step) => void;
  onNext: () => void;
  t: Translate;
}) {
  const sent = screen.kind === 'ready' ? null : screen.sent;
  const at = screen.kind === 'ready' ? screen : screen.sent;
  // Her row as it stands now: a roll answered gives her its face.
  const seat = call.seats.find((s) => s.key === at.seat.key) ?? at.seat;
  return (
    <div className="flex flex-col items-center gap-6 py-6 text-center">
      <FighterLines seat={seat} step={at.step} retie={screen.kind === 'ready'} t={t} />
      {sent && (
        <Faces
          rows={screen.kind === 'rolled' ? screen.rows : []}
          faces={sent.step === 'initiative' ? INITIATIVE_FACES : call.stock.length}
          stock={call.stock}
          t={t}
        />
      )}
      {screen.kind === 'rolled' ? (
        <Focused key={`${seat.key}:next`} onClick={onNext}>
          {t('organizer.armoury.roll.next')}
        </Focused>
      ) : (
        <Focused
          key={`${seat.key}:roll`}
          loading={screen.kind === 'rolling'}
          disabled={busy}
          onClick={() => onRoll(seat, at.step)}
        >
          {t('organizer.armoury.roll.roll')}
        </Focused>
      )}
    </div>
  );
}

/** "Initiative" or "Weapon", her name, her team; a tie she rolls again says so. */
function FighterLines({
  seat,
  step,
  retie,
  t,
}: {
  seat: CallSeat;
  step: Step;
  retie: boolean;
  t: Translate;
}) {
  return (
    <div className="flex flex-col items-center gap-2">
      <p className="text-sm font-semibold uppercase tracking-wide text-muted">
        {t(
          step === 'initiative'
            ? 'organizer.armoury.roll.initiative'
            : 'organizer.armoury.roll.weapon',
        )}
      </p>
      <p className="font-display text-5xl font-semibold text-foreground" data-testid="roll-fighter">
        {fighterWords(seat, t)}
      </p>
      <p className="text-xl text-foreground-secondary">{seat.teamName}</p>
      {retie && step === 'initiative' && seat.initiative.length > 0 && (
        <p className="text-lg text-warning">
          {t('organizer.armoury.roll.tied', { faces: initiativeWords(seat, t) })}
        </p>
      )}
    </div>
  );
}

/**
 * The faces of one press, in order, one dice each, about a second apart: "Rapier: none left",
 * then "Sabre". Under reduced motion every face shows at once and no timer starts.
 */
function Faces({
  rows,
  faces,
  stock,
  t,
}: {
  rows: CallRoll[];
  faces: number;
  stock: readonly ArmouryWeapon[];
  t: Translate;
}) {
  const reduced = useReducedMotion();
  const [at, setAt] = useState(0);
  const last = rows.length - 1;
  useEffect(() => {
    if (reduced || at >= last) return;
    const next = setTimeout(() => setAt(at + 1), FACE_STEP_MS);
    return () => clearTimeout(next);
  }, [reduced, at, last]);
  const now = reduced ? Math.max(last, 0) : at;
  const row = rows[now];
  const words = (r: CallRoll) => (r.kind === 'weapon' ? weaponFaceWords(r, stock, t) : undefined);
  return (
    <div className="flex flex-col items-center gap-2">
      {rows.slice(0, now).map((r) => (
        <p key={r.seq} className="text-lg text-muted" data-testid="roll-face">
          {words(r)}
        </p>
      ))}
      <Dice
        key={reduced ? 'all' : now}
        faces={row?.faces ?? faces}
        value={row?.face ?? null}
        label={row && words(row)}
      />
    </div>
  );
}

/**
 * A button that takes the focus when it appears (each new Fighter, then "Next") and when it turns
 * live again: a browser drops the focus of a disabled button, and a press that failed leaves
 * "Roll" live with nothing focused.
 */
function Focused(props: ButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const live = !props.disabled;
  useEffect(() => {
    if (live) ref.current?.focus();
  }, [live]);
  return <Button ref={ref} size="lg" className="min-w-48" {...props} />;
}
