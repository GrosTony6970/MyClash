/**
 * A series of duels for the pad's card ladder (slice 6 B6, ruling 1244): Lyon (red) meets Paris
 * (blue), 3 duels in a Pool. Lyon: Anna (seat 1), Ben (seat 2), Chloé (seat 3). The entry "leaving
 * the piste" escalates yellow, red, black, so each card says which count it was priced on.
 */
import type { ExistingPenaltyForSanction, PenaltyCard } from '@myclash/types';
import type { LineupRow } from '@myclash/types/lineups';
import type { OutboxEntry } from './db';
import type { DuelCards } from './duel-card-key';
import type { UnionRow } from './kept-lineups';

export const LYON = 'team-lyon';
export const PARIS = 'team-paris';

export const LEAVING = {
  id: 'entry-leaving',
  group_number: 4,
  ref_number: '4',
  short_name: 'Leaving the piste',
  description: 'Yellow, then red, then black',
  sanctions: ['yellow', 'red', 'black'] as PenaltyCard[],
};

export const RULESET = {
  yellow_card_points: 0,
  red_card_points: -1,
  black_card_points: -3,
  penalty_ruleset_entries: [LEAVING],
};

/** 3 duels, every one fought (a Pool). */
export const POOL_DUELS = { rounds: 3, fightAll: true, extra: false, duels: true };

export const SEAT = { anna: 1, ben: 2, chloe: 3 } as const;
export type Member = keyof typeof SEAT;
export const stampOf = (who: Member) => ({ teamSlotId: `slot-${who}`, position: SEAT[who] });

/** Lyon's pick of duel N, as "Who fights?" writes it. */
export const pick = (who: Member, duel: number, turn = duel): LineupRow => ({
  id: `lu-${who}-${duel}`,
  teamId: LYON,
  turn,
  position: SEAT[who],
  teamSlotId: `slot-${who}`,
  name: who,
  removed: false,
  occurredAt: `2026-12-08T10:0${turn}:00.000Z`,
  recordedAt: `2026-12-08T10:0${turn}:00.000Z`,
  voided: false,
  duel,
});

/** A prior of Lyon as the server sends it on a duel bout: keyed by its Fighter (call 18). */
export const prior = (
  fighterKey: string,
  card: PenaltyCard = 'yellow',
): ExistingPenaltyForSanction => ({
  sideId: LYON,
  groupNumber: LEAVING.group_number,
  card,
  source: 'ruleset',
  voided: false,
  fighterKey,
});

let seq = 0;
/** A card of Lyon the tablet still holds: queued in duel `round`, stamped or not. */
export function queuedCard(round: number, over: Partial<OutboxEntry> = {}): OutboxEntry {
  seq += 1;
  return {
    kind: 'penalty',
    clientUuid: `card-${seq}`,
    matchId: 'm1',
    sequence: seq,
    occurredAt: `2026-12-08T11:00:${String(seq % 60).padStart(2, '0')}.000Z`,
    createdAt: Date.now(),
    attempts: 0,
    teamId: LYON,
    rulesetEntryId: LEAVING.id,
    round,
    ...over,
  };
}

/** Duel cards of the Pool bout: Lyon's seats from its summary, the picks as the tablet holds them. */
export const poolCards = (union: readonly UnionRow[], sizes = { [LYON]: 3 }): DuelCards => ({
  plan: POOL_DUELS,
  union,
  sizes,
});
