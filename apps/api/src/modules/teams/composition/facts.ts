import { Logger } from '@nestjs/common';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { mostDuelsOf } from '@myclash/types';
import type { GenderCategory } from '@myclash/types/gender';

/**
 * The facts a team's roster is judged on (slice 7a, Calls 2 and 6): who sits where, each named
 * member's Club and the rating taken for her, each Slot holder's gender (slice 7b), the
 * Tournament's weapon, and the most duels a bout of a series fights. Pure but for one warning (a
 * format that does not parse): the readers (the Teams list, the members check) read the rows and
 * hand them here, and neither builds facts of its own.
 */

const logger = new Logger('TeamFacts');

/**
 * The damaged formats already said aloud, keyed by the stored format object of one read. A read
 * fetches its Tournament once, and every facts build of that read shares that object: one per team
 * on the Teams list, up to four at a roster save. So a read warns once, and the next read, which
 * fetches a new object, warns again. A caller that copied the format would warn twice, never zero.
 */
const saidAloud = new WeakSet<object>();

/** A rating taken for a member (`rating` null: unrated), or none taken yet. */
export type RatingFact = { taken: true; rating: number | null } | { taken: false };

export interface MemberFact {
  personId: string;
  /** The Slot number; null for a Reserve. */
  position: number | null;
  /** Null: no Club, which matches nobody (ruling 1315). */
  clubId: string | null;
  rating: RatingFact;
  /**
   * Her gender at the Event (`eventGenderOf`, ruling 1319); null: not known, never a woman. Always
   * null for a Reserve: her gender is never read (ruling 1222).
   */
  gender: GenderCategory | null;
}

export interface TeamFacts {
  size: number;
  /** The Slot holders by Slot number, then the Reserves. An empty seat is no member. */
  members: MemberFact[];
  /** The Tournament's weapon; null for none. */
  weapon: string | null;
  /** The most duels of a phase of the Tournament's series (`mostDuelsOf`); null with no series. */
  mostDuels: number | null;
}

/** A rating frozen when the member was named (`team_member_ratings`). */
export interface FrozenRating {
  personId: string;
  weapon: string;
  rating: number | null;
}

export interface TeamFactsInput {
  tournament: { weapon: string | null; ruleset_config: unknown };
  size: number;
  seats: readonly { position: number; personId: string }[];
  reserves: readonly string[];
  /** Each named member's Club. Absent: every Club is null (no Club rule asked for them). */
  clubs?: ReadonlyMap<string, string | null>;
  /** Each Slot holder's gender. Absent: every gender is null (no women rule asked for them). */
  genders?: ReadonlyMap<string, GenderCategory | null>;
  /** The team's stored rows. */
  frozen: readonly FrozenRating[];
  /** The ratings this save sends; empty for the list. */
  fresh: ReadonlyMap<string, number | null>;
}

/**
 * The most duels of the Tournament's series, read as the standings read the format
 * (`pool-standings.service.ts`). A Tournament with no series never reaches `mostDuelsOf`. A stored
 * format that does not parse (an archive restored raw, a hand edit) gives null, never a throw: the
 * Teams list must answer, and the cap then counts the seats only. That count is in the cap's rule
 * key, so it is said aloud, once per read (`saidAloud`): every cap acceptance of the Tournament
 * may stop holding.
 */
function mostDuelsIn(rulesetConfig: unknown): number | null {
  const config =
    typeof rulesetConfig === 'object' && rulesetConfig !== null
      ? (rulesetConfig as Record<string, unknown>)
      : {};
  let duels;
  try {
    duels = normalizeMatchFormatConfig(config['matchFormat'] ?? {}).teamDuels;
  } catch {
    if (!saidAloud.has(config)) {
      saidAloud.add(config);
      logger.warn(
        "a Tournament's stored match format does not parse: the team rating cap counts the seats only",
      );
    }
    return null;
  }
  return duels === undefined ? null : mostDuelsOf(duels);
}

/**
 * The one rule of "taken" (Call 6): a rating this save sends, else a frozen row of the weapon in
 * force. A row of another weapon is not taken: the members check rates her again.
 */
function ratingFactOf(
  personId: string,
  weapon: string | null,
  frozen: readonly FrozenRating[],
  fresh: ReadonlyMap<string, number | null>,
): RatingFact {
  if (fresh.has(personId)) return { taken: true, rating: fresh.get(personId) ?? null };
  const row = frozen.find((stored) => stored.personId === personId);
  return row !== undefined && weapon !== null && row.weapon === weapon
    ? { taken: true, rating: row.rating }
    : { taken: false };
}

/** The one builder of a team's facts. */
export function teamFactsOf(input: TeamFactsInput): TeamFacts {
  const weapon = input.tournament.weapon || null;
  const memberOf = (personId: string, position: number | null): MemberFact => ({
    personId,
    position,
    clubId: input.clubs?.get(personId) ?? null,
    rating: ratingFactOf(personId, weapon, input.frozen, input.fresh),
    gender: input.genders?.get(personId) ?? null,
  });
  const seats = [...input.seats].sort((a, b) => a.position - b.position);
  return {
    size: input.size,
    members: [
      ...seats.map((seat) => memberOf(seat.personId, seat.position)),
      ...input.reserves.map((personId) => memberOf(personId, null)),
    ],
    weapon,
    mostDuels: mostDuelsIn(input.tournament.ruleset_config),
  };
}

/**
 * The members whose rating is not taken: the members check rates exactly them, and the roster
 * write stores exactly those (a row of another weapon is replaced, migration 0304).
 */
export function toRateOf(facts: TeamFacts): string[] {
  return facts.members.filter((member) => !member.rating.taken).map((member) => member.personId);
}

/** How many members the cap sums: the best `max(size, most duels)` (ruling 1316). */
export function capCountOf(facts: TeamFacts): number {
  return Math.max(facts.size, facts.mostDuels ?? 0);
}
