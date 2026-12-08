/**
 * The Fighter a team's card counts for on a series of duels, on the tablet (ruling 1244; slice 6
 * plan, calls 17, 18). The server keys each prior it sends (`fighterKey`, `cardKeysOf`); the pad
 * keys the cards it still holds, and the card a button shows, by the same owner (`fighterKeyOf`):
 * the card's stamp, else the pair of its duel in the bout's line-up rows (`duelPairOf`), else duel
 * N's seat, else the duel itself. A team of a relay counts as one (ruling 976): no key.
 *
 * Pure: no React, no Dexie.
 */
import type { ExistingPenaltyForSanction, SeriesPlan } from '@myclash/types';
import { duelLadder, duelPairOf, fighterKeyOf } from '@myclash/types/duels';
import { onPisteOf, type SlotStamp } from '@myclash/types/lineups';
import type { MatchInfo } from '../components/MatchView';
import type { OutboxEntry } from './db';
import type { UnionRow } from './kept-lineups';
import { teamSizeOf } from './pad-tally';
import type { QueuedCard, QueuedCardPricing } from './price-queued-cards';
import { openDuelOf } from './queued-context';

/** What keys a card of a series of duels: the bout's plan, its line-up rows, each team's seats. */
export interface DuelCards {
  plan: SeriesPlan;
  union: readonly UnionRow[];
  /** Each team's seats, by team id; a team whose roster was not read has none. */
  sizes: Record<string, number>;
}

/** The bout's teams as the key reads them: their ids and their seats. */
export type DuelTeams = Pick<MatchInfo, 'redTeamId' | 'blueTeamId' | 'redTeam' | 'blueTeam'>;

/** The `DuelCards` of a bout: each team's seats from its summary (`teamSizeOf`). */
export function duelCardsOf(
  plan: SeriesPlan,
  union: readonly UnionRow[],
  teams: DuelTeams,
): DuelCards {
  const sizes: Record<string, number> = {};
  for (const [teamId, team] of [
    [teams.redTeamId, teams.redTeam],
    [teams.blueTeamId, teams.blueTeam],
  ] as const) {
    const size = teamSizeOf(team);
    if (teamId && size !== null) sizes[teamId] = size;
  }
  return { plan, union, sizes };
}

/**
 * The key of one team's card: the pad's one caller of the server's owner. A team whose roster was
 * not read reads the plan's regular duels as its seats: duel N is seat N while N is one of them,
 * the server's answer whenever the team holds that many seats. It matters only to a card with no
 * stamp and no pair.
 */
export function padCardKeyOf(
  card: { teamId: string; stamp?: SlotStamp | undefined; round: number },
  { plan, union, sizes }: DuelCards,
): string {
  const seats = { size: sizes[card.teamId] ?? plan.rounds, rounds: plan.rounds };
  const pair = duelPairOf(union, card.teamId, card.round);
  return fighterKeyOf(card.stamp ?? null, pair, card.round, seats);
}

/** The key of a card of `teamId` tapped now: who is on for it (the write's stamp), in the open duel. */
export function cardKeyNow(
  teamId: string,
  duelCards: DuelCards,
  now: { currentRound: number; queued: readonly OutboxEntry[] },
): string {
  const on = onPisteOf(duelCards.union, teamId);
  const stamp = on ? { teamSlotId: on.teamSlotId, position: on.position } : undefined;
  const round = openDuelOf(now.currentRound, now.queued);
  return padCardKeyOf({ teamId, stamp, round }, duelCards);
}

/** Where the pricer counts a card: a slot of its working map, and the side key it counts under. */
export interface LadderSlot {
  slot: string;
  sideId: string;
}

/**
 * The ladder a queued card is priced on. A Fighter's Registration, or a team that is no duel
 * team, counts as its side (`sideId`). A team's card of a series of duels counts for its Fighter:
 * the slot is the team's key (two nameless teams both have a `seat:2`), seeded at first from the
 * team's priors of that key (`duelLadder`, as the server counts), and the key is noted by the
 * card's id (`cardKeys`) for the button's count. Null: a duel card whose duel the tablet does not
 * know (a row of before rows kept their round) is not priced.
 */
export function ladderOf(
  sideId: string,
  queued: QueuedCard,
  { duelCards, priors }: QueuedCardPricing,
  working: Map<string, ExistingPenaltyForSanction[]>,
  cardKeys: Record<string, string>,
): LadderSlot | null {
  if (!duelCards || !queued.teamId) return { slot: sideId, sideId };
  if (queued.round === null) return null;
  const { teamId } = queued;
  const key = padCardKeyOf({ teamId, stamp: queued.stamp, round: queued.round }, duelCards);
  const slot = `${teamId} ${key}`;
  if (!working.has(slot)) working.set(slot, duelLadder(priors?.[teamId] ?? [], key));
  if (queued.clientUuid) cardKeys[queued.clientUuid] = key;
  return { slot, sideId: key };
}
