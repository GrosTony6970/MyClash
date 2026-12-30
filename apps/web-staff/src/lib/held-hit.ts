/**
 * What a held hit's row says about its bout and its Fighters (ruling 243).
 *
 * The refused-hits inbox showed "Clean hit, 14:32" and a reason: nobody could
 * read a held hit out to a super admin after the Event. The names come from the
 * row itself (`OutboxEntry.bout`), saved when the hit was scored.
 *
 * Pure, out of the component: web-staff has no React test setup.
 */

import {
  holdsItsBout,
  kindOf,
  type BoutNames,
  type ExchangeType,
  type HoldsBoutKind,
  type LineupChange,
  type OutboxKind,
  type RejectedEntry,
} from '../offline/db';
import type { ClockPress } from '@myclash/types';
import type { ConfirmOptions } from '@myclash/ui';
import { cardWord } from './card-word';
import { heldReason } from './refusal-copy';

type Translate = (key: string, values?: Record<string, string | number>) => string;

type Held = Pick<
  RejectedEntry,
  | 'kind'
  | 'bout'
  | 'firstStrikerColor'
  | 'firstStrikeValue'
  | 'afterblowValue'
  | 'points'
  | 'cardedColor'
  | 'cardName'
  | 'directCard'
  | 'reason'
  | 'lineup'
>;

/**
 * Which clock button a held press is. A row that names none (a broken row)
 * reads as any entry the pad cannot name. No `default`: a fifth button does
 * not compile.
 */
export function heldPressLabel(action: ClockPress | undefined, t: Translate): string {
  switch (action) {
    case 'start':
      return t('scoring.quarantine.typePressStart');
    case 'halt':
      return t('scoring.quarantine.typePressHalt');
    case 'resume':
      return t('scoring.quarantine.typePressResume');
    case 'end':
      return t('scoring.quarantine.typePressEnd');
    case undefined:
      return t('scoring.quarantine.typeUnknown');
  }
}

/**
 * Which round button a held round press is, with its round: "Start round 2",
 * "End round 1". A row that names no button or no round (a broken row) reads
 * as any entry the pad cannot name. No `default`: a third button does not
 * compile.
 */
export function heldRoundLabel(
  held: Pick<RejectedEntry, 'roundAction' | 'round'>,
  t: Translate,
): string {
  if (held.round === undefined) return t('scoring.quarantine.typeUnknown');
  switch (held.roundAction) {
    case 'advance':
      return t('scoring.quarantine.typeRoundAdvance', { round: held.round });
    case 'end':
      return t('scoring.quarantine.typeRoundEnd', { round: held.round });
    case undefined:
      return t('scoring.quarantine.typeUnknown');
  }
}

/**
 * Which step of a level bout a held row is, in the words of its button:
 * "Extra time 60s", "Sudden death". A row that names none (a broken row) reads
 * as any entry the pad cannot name. No `default`: a third step does not compile.
 */
export function heldLevelLabel(level: RejectedEntry['level'], t: Translate): string {
  switch (level?.kind) {
    case 'extra_time':
      return t('scoring.level.playExtraTime', { seconds: level.seconds ?? 0 });
    case 'sudden_death':
      return t('scoring.level.playSuddenDeath');
    case undefined:
      return t('scoring.quarantine.typeUnknown');
  }
}

/**
 * An exhaustive switch, not `t(\`scoring.exchangeType.${type}\`)`.
 *
 * A template-literal key is invisible to the i18n reference test, which is what
 * keeps EN and FR in step — it would need a manual dynamic-prefix entry, and a
 * new ExchangeType would then ship with no French at all. This way the compiler
 * flags the gap instead.
 */
function exchangeTypeLabel(type: ExchangeType, t: Translate): string {
  switch (type) {
    case 'clean':
      return t('scoring.quarantine.typeClean');
    case 'afterblow':
      return t('scoring.quarantine.typeAfterblow');
    case 'double':
      return t('scoring.quarantine.typeDouble');
    case 'no_exchange':
      return t('scoring.quarantine.typeNoExchange');
  }
}

/**
 * What a held row is, in one word.
 *
 * The queue carries penalties as well as exchanges now, and a penalty has no
 * `type` — so this row can no longer assume one. A pre-v3 row also has no
 * `kind`; every reader treats that as 'exchange'. A clock press is a third
 * kind, named by its button. No `default`: a new kind does not compile.
 */
export function entryLabel(entry: RejectedEntry, t: Translate): string {
  switch (kindOf(entry)) {
    case 'press':
      return heldPressLabel(entry.pressAction, t);
    case 'round':
      return heldRoundLabel(entry, t);
    case 'level':
      return heldLevelLabel(entry.level, t);
    case 'penalty':
      return t('scoring.quarantine.typePenalty');
    case 'correction':
      return t('scoring.quarantine.typeCorrection');
    case 'protest':
      return t('scoring.quarantine.typeProtest');
    case 'lineup':
      return t('pad.quarantine.typeLineup');
    case 'orders':
      return t('pad.quarantine.typeOrders');
    case 'exchange':
      return entry.type ? exchangeTypeLabel(entry.type, t) : t('scoring.quarantine.typeUnknown');
  }
}

/**
 * A held row that holds its bout (`holdsItsBout`): the only one the clock's notice
 * is said of, since the rows of its bout wait behind it.
 */
type HoldsBout = { kind?: HoldsBoutKind };

/**
 * The notice's first sentence, by the kind of the held row. No `default`, and no `lineup` case: a
 * change of fighter holds nothing of its bout, so the notice is never said of one.
 */
function heldWhat(held: HoldsBout, t: Translate): string {
  switch (kindOf(held)) {
    case 'press':
      return t('scoring.clock.pressHeld');
    case 'round':
      return t('scoring.clock.roundHeld');
    case 'level':
      return t('scoring.clock.levelHeld');
    case 'penalty':
    case 'correction':
    case 'protest':
    case 'exchange':
      return t('scoring.clock.entryHeld');
  }
}

/**
 * What the bout's screen says at the clock while the inbox holds a row of this
 * bout: what was refused, why, and that what is pressed now waits behind it.
 * Null with no held row. A hit and a card stop their bout as a press does
 * (operator, 2026-10-10), so the official is told the same way. `duels`: the
 * bout's plan runs a series of duels (`heldReason`).
 */
export function heldRowNotice(
  held:
    (Pick<RejectedEntry, 'rejectedReason' | 'rejectedCode' | 'endScore'> & HoldsBout) | undefined,
  t: Translate,
  duels = false,
): string | null {
  if (!held) return null;
  const what = heldWhat(held, t);
  return `${what} ${heldReason(held, t, duels)} ${t('scoring.clock.pressHeldWaits')}`;
}

/**
 * How many rows of its bout wait behind a held row, or null for none. `t()`
 * has no plural engine, so one row has its own key.
 */
export function heldWaitingLine(count: number, t: Translate): string | null {
  if (count <= 0) return null;
  return count === 1
    ? t('scoring.quarantine.pressWaitingOne')
    : t('scoring.quarantine.pressWaitingMany', { count });
}

/**
 * The question before a held row is discarded.
 *
 * Discarding destroys a hit a referee scored. The only legitimate reason is
 * that it has already been re-entered by hand, so the question says so rather
 * than asking a generic "are you sure". A press is no hit: its question says
 * what its discard does to the rows of its bout that wait behind it.
 */
const DISCARD_ENTRY = {
  title: 'scoring.quarantine.discardTitle',
  body: 'scoring.quarantine.discardBody',
};
/** The question's title and body, by the kind of the row: a kind with none does not compile. */
const DISCARD_WORDS: Record<OutboxKind, { title: string; body: string }> = {
  exchange: DISCARD_ENTRY,
  penalty: DISCARD_ENTRY,
  correction: {
    title: 'scoring.quarantine.discardCorrectionTitle',
    body: 'scoring.quarantine.discardCorrectionBody',
  },
  press: {
    title: 'scoring.quarantine.discardPressTitle',
    body: 'scoring.quarantine.discardPressBody',
  },
  round: {
    title: 'scoring.quarantine.discardRoundTitle',
    body: 'scoring.quarantine.discardRoundBody',
  },
  level: {
    title: 'scoring.quarantine.discardLevelTitle',
    body: 'scoring.quarantine.discardLevelBody',
  },
  protest: {
    title: 'scoring.quarantine.discardProtestTitle',
    body: 'scoring.quarantine.discardProtestBody',
  },
  lineup: {
    title: 'pad.quarantine.discardLineupTitle',
    body: 'pad.quarantine.discardLineupBody',
  },
  orders: {
    title: 'pad.quarantine.discardOrdersTitle',
    body: 'pad.quarantine.discardOrdersBody',
  },
};

export function discardQuestion(held: Pick<RejectedEntry, 'kind'>, t: Translate): ConfirmOptions {
  const { title, body } = DISCARD_WORDS[kindOf(held)];
  return {
    title: t(title),
    description: t(body),
    confirmLabel: t('scoring.quarantine.discardConfirm'),
    cancelLabel: t('common.cancel'),
    danger: true,
  };
}

/**
 * How many entries "Discard all of this match" takes off the tablet: the rows
 * of the bout the inbox holds that hold their bout (`holdsItsBout`, what
 * `discardBoutOf` deletes), and the rows that wait behind them.
 */
export function boutEntryCount(
  entry: Pick<RejectedEntry, 'matchId'>,
  held: readonly Pick<RejectedEntry, 'matchId' | 'kind'>[],
  waiting: number,
): number {
  const ofBout = held.filter((row) => row.matchId === entry.matchId && holdsItsBout(row));
  return ofBout.length + waiting;
}

/**
 * The question before every entry of a bout is discarded: one question, with
 * how many go. The button is offered only with a row waiting behind a held
 * one, so the count is two or more and `t()` needs no sentence for one.
 */
export function discardBoutQuestion(count: number, t: Translate): ConfirmOptions {
  return {
    title: t('scoring.quarantine.discardBoutTitle', { count }),
    description: t('scoring.quarantine.discardBoutBody', { count }),
    confirmLabel: t('scoring.quarantine.discardConfirm'),
    cancelLabel: t('common.cancel'),
    danger: true,
  };
}

/** The names the bout screen shows, for the row a hit of that bout is queued with. */
export function boutNames(match: {
  roundCode?: string;
  matchNumberLabel: string;
  redFighterName?: string;
  blueFighterName?: string;
}): BoutNames {
  return {
    label: match.roundCode || match.matchNumberLabel,
    red: match.redFighterName ?? '',
    blue: match.blueFighterName ?? '',
  };
}

/** "LSW-P1-M3 · Dupont – Martin", with whatever the row holds; null with nothing. */
export function heldBoutLine(held: Held): string | null {
  const bout = held.bout;
  if (!bout) return null;
  const fighters = bout.red && bout.blue ? `${bout.red} – ${bout.blue}` : '';
  return [bout.label, fighters].filter(Boolean).join(' · ') || null;
}

/**
 * A Fighter by name; on a row with no name, by the pad's own word for that side
 * ("Fighter 1": the two sides' colours are the Tournament's to choose).
 */
function fighterOf(held: Held, color: 'red' | 'blue', t: Translate): string {
  const side = color === 'red' ? t('scoring.lice.red') : t('scoring.lice.blue');
  return held.bout?.[color] || side;
}

/**
 * Which card a held row is: the penalty-list entry the referee tapped, or, for a
 * direct card, its colour and the reason the referee typed. The colour is worded
 * when the row is READ, so it follows the reader's language.
 */
function cardOf(held: Held, t: Translate): string | undefined {
  if (!held.directCard) return held.cardName;
  return [cardWord(held.directCard, t), held.reason].filter(Boolean).join(' · ');
}

/** Who a change of fighter puts on: "Lyon: Chloé as number 2", or "Lyon: Fighter 3" for nobody. */
function lineupWho({ teamName, name, position }: LineupChange, t: Translate): string {
  return name
    ? t('pad.quarantine.lineupWho', { team: teamName, name, position })
    : t('pad.quarantine.lineupWhoEmpty', { team: teamName, position });
}

/**
 * Who scored, or which card and who it is against (ruling 246; a row queued
 * before that names only the Fighter). Null for a double, a no-exchange and a
 * card or a protest queued before the row knew its corner: there is nobody to name. Null
 * for a clock press too: it holds no striker, and its label says which button. A change of
 * fighter names its team and who goes on. Declared orders name nobody (recon Call 10): null.
 */
export function heldWhoLine(held: Held, t: Translate): string | null {
  // No `default`: a new kind of row says here who it names.
  switch (kindOf(held)) {
    case 'lineup':
      return held.lineup ? lineupWho(held.lineup, t) : null;
    case 'orders':
    case 'press':
    case 'round':
    case 'level':
      return null;
    // A protest names who protested, from its Fighter's corner.
    case 'protest':
      return held.cardedColor
        ? t('scoring.quarantine.protestBy', { who: fighterOf(held, held.cardedColor, t) })
        : null;
    case 'correction':
      return correctionWho(held, t);
    case 'penalty':
      return cardWho(held, t);
    case 'exchange':
      return hitWho(held, t);
  }
}

/** "Dupont +2": whose score, and the points added or taken. */
function correctionWho(held: Held, t: Translate): string | null {
  if (!held.cardedColor || held.points === undefined) return null;
  const points = held.points > 0 ? `+${held.points}` : String(held.points);
  return t('scoring.quarantine.correctionFor', {
    who: fighterOf(held, held.cardedColor, t),
    points,
  });
}

function cardWho(held: Held, t: Translate): string | null {
  if (!held.cardedColor) return null;
  const against = t('scoring.quarantine.cardAgainst', {
    who: fighterOf(held, held.cardedColor, t),
  });
  const card = cardOf(held, t);
  return card ? `${card} · ${against}` : against;
}

function hitWho(held: Held, t: Translate): string | null {
  if (!held.firstStrikerColor || held.firstStrikeValue === undefined) return null;
  const who = fighterOf(held, held.firstStrikerColor, t);
  const points = held.firstStrikeValue;
  return held.afterblowValue === undefined
    ? t('scoring.quarantine.scored', { who, points })
    : t('scoring.quarantine.scoredAfterblow', { who, points, afterblow: held.afterblowValue });
}
