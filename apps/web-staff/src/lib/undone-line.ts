/**
 * What the round-break screen says after an undo that left its round closed
 * (operator, 2026-10-11).
 *
 * A round "End round" closed stays closed when one of its entries is
 * cancelled: the server moves its score and keeps its winner. The screen
 * stayed up on another score with no word. It now names the entry that was
 * cancelled and says the round stays closed.
 *
 * The race NOT handled: an undo tapped in the moment after the server took
 * "End round" and before the bout is read again. The screen then forgets the
 * round it had closed (`usePadRounds`, `forget`), closes, and opens again at
 * the read with no sentence and with its one undo per break given back.
 *
 * Pure, out of the component: web-staff has no React test setup.
 */
import {
  buildUnifiedTimeline,
  exchangeOptionLabel,
  type BuildTimelineArgs,
  type ExchangeRow,
  type MatchProtest,
  type MatchScoreCorrection,
  type Penalty,
  type UnifiedEvent,
} from '@myclash/ui';
import { sideIdOf, type BoutSides } from './bout-sides';
import type { UndoneEntry } from './clear-last';

/** The bout as its screen holds it, at the tap of the undo. */
interface BoutOnScreen {
  scoring: {
    activeExchanges: ExchangeRow[];
    pendingExchanges: ExchangeRow[];
    activePenalties: Penalty[];
    pendingPenalties: Penalty[];
    activeCorrections: MatchScoreCorrection[];
    pendingCorrections: MatchScoreCorrection[];
    activeProtests: MatchProtest[];
    pendingProtests: MatchProtest[];
  };
  match: BoutSides & { redFighterName?: string; blueFighterName?: string };
  config: BuildTimelineArgs['config'];
  t: BuildTimelineArgs['t'];
}

/**
 * The entry an undo took, worded as the bout's list words it, with the number
 * it has there (`exchangeOptionLabel`, the one owner of that line). A protest
 * has no `#N` there, so it is named as its row names it ("Protest 2"), with its
 * fighter. Null when this screen's list does not hold it: another tablet scored
 * it a moment ago.
 */
export function entryLine(entry: UndoneEntry, bout: BoutOnScreen): string | null {
  const { scoring, match, config, t } = bout;
  const list = buildUnifiedTimeline({
    exchanges: [...scoring.activeExchanges, ...scoring.pendingExchanges],
    penalties: [...scoring.activePenalties, ...scoring.pendingPenalties],
    corrections: [...scoring.activeCorrections, ...scoring.pendingCorrections],
    protests: [...scoring.activeProtests, ...scoring.pendingProtests],
    redName: match.redFighterName ?? t('scoring.lice.red'),
    blueName: match.blueFighterName ?? t('scoring.lice.blue'),
    // Each line is placed by side key: a team's card names no Registration.
    redSideId: sideIdOf(match, 'red'),
    blueSideId: sideIdOf(match, 'blue'),
    t,
    config,
  });
  // A line of the server's is found by the server's id, a waiting one by the tablet's.
  const line = list.find((row) => row.rawId === entry.id || row.rawId === entry.clientUuid);
  return line ? eventLine(line, t) : null;
}

/** One line of the bout's list in words: the undo names what it took with it, the bar the last entry. */
export function eventLine(line: UnifiedEvent, t: BuildTimelineArgs['t']): string {
  return line.kind === 'protest'
    ? t('scoring.lice.undoneProtest', { protest: line.typeLabel, fighter: line.fighterLabel })
    : exchangeOptionLabel(line);
}

/**
 * "Cancelled: <entry>. Round N stays closed." With no name when the list did not hold the entry.
 * A series of duels (the plan's `duels`) says "Duel N" (slice 6).
 */
export function roundStaysClosed(
  label: string | null,
  round: number,
  t: BuildTimelineArgs['t'],
  duels: boolean,
): string {
  const at = { round: String(round) };
  if (duels) {
    return label
      ? t('scoring.rounds.undoneDuelStaysClosed', { ...at, entry: label })
      : t('scoring.rounds.undoneUnnamedDuelStaysClosed', at);
  }
  return label
    ? t('scoring.rounds.undoneStaysClosed', { entry: label, round: String(round) })
    : t('scoring.rounds.undoneUnnamedStaysClosed', { round: String(round) });
}
