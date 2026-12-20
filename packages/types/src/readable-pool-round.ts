/**
 * What Claude's two drafts of a later pool round say alike, by name (slice S7, ruling 1062): the part of
 * `ReadableDraftAction` they share. Types only, as `readable-draft.ts`.
 */
import type { PoolTier } from './tournament-format';

/** A Pool of a later pool round: its number, its name ("Pool 6", or "Gold"), its seats, its level. */
export interface ReadableRoundPool {
  number: number;
  /** Absent when it cannot be shown. */
  name?: string;
  size: number;
  /** Null: a round without levels. */
  tier: PoolTier | null;
}

/** What Claude's two drafts of a later pool round say alike (slice S7, ruling 1062). */
export interface ReadablePoolRound {
  /** Absent when it cannot be shown. */
  tournament?: string;
  round: number;
  /** A team Tournament: its teams go on. */
  teams: boolean;
  /** The round's Pools once this is applied, the Upper ones first. */
  pools: ReadableRoundPool[];
  /**
   * The Pools that go, named as they are BEFORE this is applied. One that stays may take that name:
   * Upper Pool 6 goes, and Lower Pool 7 becomes Pool 6.
   */
  poolsGone: Array<{ name?: string; tier: PoolTier | null }>;
  /** The bouts that go and had a time or a piste. */
  placedBoutsGone: number;
  /** The referee duties that go with the Pools and bouts that go. */
  dutiesGone: number;
  /** The bouts it adds: none has a time or a piste. Every bout, when the round was not prepared. */
  newBoutsWithoutTime: number;
  /** The round after it is prepared, and its Pools take new numbers. */
  renumbers: boolean;
}
