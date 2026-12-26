/**
 * What an Undo or a Redo is about, in the reader's language: "12 bouts of Pool A moved", "Lunch deleted".
 * The server sends ids and kinds (`ScheduleChangeSummary`); the board knows the names of its bouts.
 */
import type { ChangedBar, ScheduleChangeSummary } from '@myclash/types';
import type { PoolTier } from '@myclash/types/tournament-format';
import { displayName } from '@/lib/block-name';
import { poolWithRound } from '@/lib/pool-round-label';
import type { UndoMessage } from './useScheduleUndo';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** What the board calls a bout, and the Pool it is in. */
export interface NamedBout {
  id: string;
  roundCode?: string;
  matchNumberLabel: string;
  poolId: string | null;
  poolName: string | null;
  poolRound?: number | null;
  poolTier?: PoolTier | null;
}

/** What was done to a bar, and to bouts. */
const BAR_DONE = {
  add_bar: 'organizer.schedulePage.grid.change.barAdded',
  edit_bar: 'organizer.schedulePage.grid.change.barChanged',
  delete_bar: 'organizer.schedulePage.grid.change.barDeleted',
} as const;
const BOUTS_DONE = {
  placed: 'organizer.schedulePage.grid.change.placed',
  taken_off: 'organizer.schedulePage.grid.change.takenOff',
  length: 'organizer.schedulePage.grid.change.newLength',
  moved: 'organizer.schedulePage.grid.change.moved',
} as const;
/** The names a message lists before it counts the others. */
const NAMES_SAID = 3;

const codeOf = (bout: NamedBout): string => bout.roundCode || bout.matchNumberLabel;
const barName = (bar: ChangedBar, t: Translate): string => displayName(bar, t);

/** "LSW-P1-M3", "5 bouts of Pool A", or "12 bouts". */
function boutsText(ids: readonly string[], bouts: readonly NamedBout[], t: Translate): string {
  const known = ids.flatMap((id) => bouts.find((bout) => bout.id === id) ?? []);
  const [first] = known;
  if (ids.length === 1) return first ? codeOf(first) : t('organizer.schedulePage.grid.change.bout');
  const onePool =
    first?.poolName &&
    known.length === ids.length &&
    known.every((bout) => bout.poolId === first.poolId);
  return onePool
    ? t('organizer.schedulePage.grid.change.boutsOfPool', {
        count: ids.length,
        pool: poolWithRound(first.poolName!, first.poolRound, t, first.poolTier),
      })
    : t('organizer.schedulePage.grid.change.bouts', { count: ids.length });
}

export function changeText(
  change: ScheduleChangeSummary,
  bouts: readonly NamedBout[],
  t: Translate,
): string {
  const [bar] = change.bars;
  switch (change.kind) {
    case 'generate':
      return t('organizer.schedulePage.grid.change.generated');
    case 'reset':
      return t('organizer.schedulePage.grid.change.reset');
    case 'save_programme':
      return t('organizer.schedulePage.grid.change.programmeSaved');
    case 'delay':
      return t('organizer.schedulePage.grid.change.delayed');
    case 'add_bar':
    case 'edit_bar':
    case 'delete_bar': {
      // A bar goes with its bouts or without; a change of a bar always holds the bar.
      return t(BAR_DONE[change.kind], { name: bar ? barName(bar, t) : '' });
    }
    case 'free':
      return t('organizer.schedulePage.grid.change.freed', {
        what: boutsText(change.boutIds, bouts, t),
      });
    case 'place':
    case 'run':
    case 'group': {
      return t(BOUTS_DONE[change.bouts ?? 'moved'], {
        what: boutsText(change.boutIds, bouts, t),
      });
    }
  }
}

/** "Lunch, LSW-P1-M3, LSW-P1-M4 +2": the rows a message is about. */
function namesOf(
  ids: { bars: readonly string[]; bouts: readonly string[] },
  change: ScheduleChangeSummary,
  bouts: readonly NamedBout[],
  t: Translate,
): string {
  const names = [
    ...change.bars.filter((bar) => ids.bars.includes(bar.id)).map((bar) => barName(bar, t)),
    ...bouts.filter((bout) => ids.bouts.includes(bout.id)).map(codeOf),
  ];
  const total = ids.bars.length + ids.bouts.length;
  const said = names.slice(0, NAMES_SAID);
  // None of them is on this board's list: their number is all it can say.
  if (said.length === 0) return boutsText(ids.bouts, bouts, t);
  return said.join(', ') + (total > said.length ? ` +${total - said.length}` : '');
}

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function messageText(
  message: UndoMessage,
  bouts: readonly NamedBout[],
  t: Translate,
): string {
  if (message.kind === 'unread') return t('organizer.schedulePage.grid.change.unread');
  if (message.kind === 'removed') return `${sentence(changeText(message.change, bouts, t))}.`;
  const { answer, change } = message;
  switch (answer.answer) {
    case 'done':
      return t('organizer.schedulePage.grid.change.kept', {
        what: namesOf({ bars: [], bouts: answer.kept }, change, bouts, t),
      });
    case 'changed':
      return t('organizer.schedulePage.grid.change.changedSince', {
        what: namesOf(answer, change, bouts, t),
      });
    case 'gone':
      return t('organizer.schedulePage.grid.change.gone');
    case 'none':
      return t('organizer.schedulePage.grid.change.none');
  }
}
