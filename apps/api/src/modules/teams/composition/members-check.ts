import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  holdsRatingRule,
  teamRulesOf,
  type TeamComposition,
  type TeamRule,
  type TeamRuleFinding,
  type ShownFinding,
} from '@myclash/types/team-rules';
import { isFailedRead } from '../../../common/database-failed';
import { storedReason } from '../../../common/log-reason';
import { eventHemaRatingsId } from '../../hema-ratings/event-hema-ratings-id';
import type { HemaRatingsService } from '../../hema-ratings/hema-ratings.service';
import type { ReplaceTeamMembersDto } from '../dto/teams.dto';
import { teamCompositionRefusal } from '../team-refusals';
import { isTeamSizeLocked } from '../team-size-lock';
import { isAsShown, isLeftToAccept } from './accept';
import { compositionOf, sizeBreaksOf } from './evaluate';
import {
  teamFactsOf,
  toRateOf,
  type FrozenRating,
  type TeamFacts,
  type TeamFactsInput,
} from './facts';
import { acceptanceKeysOf } from './keys';
import { isClubRule, type RulesOf } from './composition-read';
import { gendersAtSave, isWomenRule } from './gender-facts';
import {
  acceptancesOf,
  frozenOf,
  personsOf,
  tournamentOf,
  type PersonRow,
  type TournamentRow,
} from './members-reads';
import { snapshotHeld } from './snapshot-held';

/**
 * A team's roster judged at its save, before the write (slice 7a, rulings 1219-1223, Calls 6, 15,
 * 18, 33, 36). The members write calls it after its two bout refusals, then sends its ratings and
 * acceptances in the same database call as the roster (0304 `replace_team_members`).
 *
 * - No rule, or a stored list that cannot be read: nothing more is read, nothing is sent (Calls 10,
 *   17). An unreadable list holds no rule, so it refuses nothing.
 * - The sent Persons are read within the Tournament's Event only (Call 18): a Person of another
 *   Event counts as no Club and unrated, and the function then refuses her by name. They are read
 *   only for a Club rule or a rating rule: size and Reserves rules need neither. Their genders are
 *   read only for a women rule, in a read of its own (`gendersAtSave`, slice 7b, Call 55).
 * - With a rating rule and a weapon: the members not taken (`teamFactsOf`'s one rule: no row of
 *   the weapon in force) are rated strictly, and exactly those rows are sent. A kept member keeps
 *   her frozen rating (1223). A snapshot that cannot be read sends no row: those members stay "not
 *   taken" and the answer says `ratingsNotRead` (Call 33). So does no snapshot row at all, before
 *   the first sync on this stack (Call 42): "unrated" would be false. A member with no HEMA
 *   Ratings id is unrated whatever the snapshot says: her row is sent in every case. With nobody
 *   to rate, or nobody with an id, no snapshot is read.
 * - A finding that breaks refuses the save (409 `team_composition`), unless it is accepted, or the
 *   body accepts it as it is now (`isAsShown`: the same numbers and people) and it may be accepted now
 *   (`acceptable`, Call 36). `missing` and `incomplete` never refuse (1219). A finding sent that
 *   matches none of now refuses nothing and stores nothing: its rule may be gone.
 * - A team not made yet (`team.id` null, `save_teams`) is judged by the same rules: it has no frozen
 *   rating, no stored acceptance and no bout, so none is read, and a `size` finding is never
 *   acceptable.
 *
 * THE RACE, named (the plan's races 1, 9, 10): the check reads, then the function writes. A rule
 * saved in between does not stop this roster; the function's own refusals come after this one.
 */

const logger = new Logger('TeamMembersCheck');

/** One row of `p_ratings`: the rating taken for a member today (null: unrated). */
export interface RatingSent {
  person_id: string;
  weapon: string;
  rating: number | null;
}

/** One row of `p_accepts`: the status accepted, for this roster and this rule. */
export interface AcceptanceSent {
  kind: TeamRuleFinding['kind'];
  status: TeamRuleFinding['status'];
  roster_key: string;
  rule_key: string;
  accepted_by_user_id: string;
}

export interface MembersCheck {
  ratings: RatingSent[];
  accepts: AcceptanceSent[];
  /** The snapshot could not be read: the members to rate have no rating taken (Call 33). */
  ratingsNotRead: boolean;
  /** The Tournament as the check read it: the answer judges on it, with no read of its own (Call 43). */
  tournament: RulesOf;
}

export interface MembersCheckDeps {
  db: SupabaseClient;
  ratings: Pick<HemaRatingsService, 'resolveWeightedRatings' | 'getSyncHistory'>;
}

export interface MembersSaveToJudge {
  /** The team as stored; `id` and `size` null: a team not made yet. */
  team: { id: string; size: number } | { id: null; size: null };
  dto: Pick<ReplaceTeamMembersDto, 'size' | 'seats' | 'reserves'> & { accept?: ShownFinding[] };
  userId: string;
}

/** The check of one roster, before anything is refused. */
export interface MembersJudgement extends MembersCheck {
  /** The roster's composition as stored acceptances leave it; null with no rule that can be read. */
  composition: TeamComposition | null;
  /** The rules it breaks and does not accept, when the save is to be refused for them; else none. */
  breaking: TeamRuleFinding[];
}

export async function judgeMembersSave(
  deps: MembersCheckDeps,
  save: MembersSaveToJudge & { tournamentId: string },
): Promise<MembersCheck> {
  const tournament = await tournamentOf(deps.db, save.tournamentId);
  const judged = await judgeMembers(deps, tournament, save);
  if (judged.breaking.length > 0) throw teamCompositionRefusal(judged.breaking);
  return judged;
}

/** `judgeMembersSave` on a Tournament read already, answering what it would refuse. */
export async function judgeMembers(
  deps: MembersCheckDeps,
  tournament: TournamentRow,
  save: MembersSaveToJudge,
): Promise<MembersJudgement> {
  const rules = teamRulesOf(tournament.team_rules);
  const read: RulesOf = {
    rules,
    tournament: { weapon: tournament.weapon, ruleset_config: tournament.ruleset_config },
  };
  if (rules === null || rules.length === 0) {
    const nothing = { ratings: [], accepts: [], ratingsNotRead: false, tournament: read };
    return { ...nothing, composition: null, breaking: [] };
  }
  const { dto } = save;
  const sent = [...dto.seats.map((seat) => seat.personId), ...dto.reserves];
  // The Persons hold the Clubs and the HEMA Ratings ids: a size or Reserves rule needs neither.
  const needsPersons = rules.some(isClubRule) || holdsRatingRule(rules);
  const persons = needsPersons ? await personsOf(deps.db, tournament.event_id, sent) : [];
  const input: TeamFactsInput = {
    tournament,
    size: dto.size,
    seats: dto.seats,
    reserves: dto.reserves,
    clubs: new Map(persons.map((person) => [person.id, person.club_id])),
    // The Slot holders only: the women rule never reads a Reserve (ruling 1222).
    genders: rules.some(isWomenRule)
      ? await gendersAtSave(
          deps.db,
          tournament.event_id,
          dto.seats.map((seat) => seat.personId),
        )
      : undefined,
    frozen: [],
    fresh: new Map(),
  };
  const rated = await ratingsOf(deps, rules, input, save.team.id, persons);
  const facts = teamFactsOf({ ...input, frozen: rated.frozen, fresh: rated.fresh });
  const accepted = await acceptsOf(deps.db, rules, facts, save);
  return { ratings: rated.sent, ratingsNotRead: rated.notRead, tournament: read, ...accepted };
}

interface Rated {
  frozen: FrozenRating[];
  fresh: Map<string, number | null>;
  sent: RatingSent[];
  notRead: boolean;
}

/**
 * The ratings this save takes: none without a rating rule or a weapon (Call 6). A snapshot read
 * that failed (`isFailedRead`) takes the save with no rating (Call 33); any other throw is a 500.
 */
async function ratingsOf(
  deps: MembersCheckDeps,
  rules: readonly TeamRule[],
  input: TeamFactsInput,
  teamId: string | null,
  persons: readonly PersonRow[],
): Promise<Rated> {
  const { weapon } = teamFactsOf(input);
  if (!holdsRatingRule(rules) || weapon === null) {
    return { frozen: [], fresh: new Map(), sent: [], notRead: false };
  }
  const frozen = teamId === null ? [] : await frozenOf(deps.db, teamId);
  // One row per member (0304 upserts on (team, person): a second row in one call fails it).
  const toRate = [...new Set(toRateOf(teamFactsOf({ ...input, frozen })))];
  if (toRate.length === 0) return { frozen, fresh: new Map(), sent: [], notRead: false };
  const { byPerson, notRead } = await freshRatingsOf(
    deps,
    weapon,
    persons,
    toRate,
    'at a team roster save',
  );
  const sent = [...byPerson].map(([personId, rating]) => ({ person_id: personId, weapon, rating }));
  return { frozen, fresh: byPerson, sent, notRead };
}

/**
 * The ratings of `toRate` in `weapon` read today, strictly: the members check's (a roster save) and
 * Team draw's (its candidates and its teams) one read of the snapshot. `byPerson` holds each person
 * rated, in `toRate`'s order, null for unrated: a person with no HEMA Ratings id is unrated whatever
 * the snapshot says. With no snapshot yet (Call 42) or one that cannot be read (`isFailedRead`,
 * Call 33), `notRead` is true and `byPerson` holds only the persons with no id: the others have no
 * rating taken, and the log names the moment (`at`). Any other throw is a 500. Nobody with an id:
 * no snapshot is read.
 */
export async function freshRatingsOf(
  deps: MembersCheckDeps,
  weapon: string,
  persons: readonly PersonRow[],
  toRate: readonly string[],
  at: string,
): Promise<{ byPerson: Map<string, number | null>; notRead: boolean }> {
  const hemaIdOf = new Map(persons.map((person) => [person.id, eventHemaRatingsId(person)]));
  const hemaIds = toRate.flatMap((personId) => hemaIdOf.get(personId) ?? []);
  /** `personIds` rated from `byHemaId`: a person with no HEMA Ratings id is unrated (null). */
  const takenOf = (personIds: readonly string[], byHemaId: ReadonlyMap<string, number>) =>
    new Map(
      personIds.map((personId) => {
        const hemaId = hemaIdOf.get(personId);
        return [personId, (hemaId ? byHemaId.get(hemaId) : undefined) ?? null] as const;
      }),
    );
  // Nobody to rate has an id: each is unrated whatever the snapshot says, and none is read.
  if (hemaIds.length === 0) return { byPerson: takenOf(toRate, new Map()), notRead: false };
  const notRead = (why: string) => {
    logger.warn(`ratings not taken ${at}, ${why}`);
    // Only the persons with an id wait for the snapshot; those with none are unrated already.
    const noId = toRate.filter((personId) => !hemaIdOf.get(personId));
    return { byPerson: takenOf(noId, new Map()), notRead: true };
  };
  let byHemaId: Map<string, number>;
  try {
    if (!(await snapshotHeld(deps.ratings))) return notRead('no HEMA Ratings snapshot yet');
    byHemaId = await deps.ratings.resolveWeightedRatings([...new Set(hemaIds)], weapon);
  } catch (error) {
    if (!isFailedRead(error)) throw error;
    return notRead(`the snapshot could not be read: ${storedReason(error)}`);
  }
  return { byPerson: takenOf(toRate, byHemaId), notRead: false };
}

/**
 * The acceptances this save sends, and the rules it breaks when one is not accepted. The size
 * lock is read only when the body keeps the stored size and a `size` rule breaks (Call 36): a
 * save that changes the size reached here only because no bout of the team has started.
 */
async function acceptsOf(
  db: SupabaseClient,
  rules: readonly TeamRule[],
  facts: TeamFacts,
  { team, dto, userId }: MembersSaveToJudge,
): Promise<Pick<MembersJudgement, 'accepts' | 'composition' | 'breaking'>> {
  const held = team.id === null ? [] : await acceptancesOf(db, team.id);
  const sizeLocked =
    team.id !== null &&
    dto.size === team.size &&
    sizeBreaksOf(rules, facts) &&
    (await isTeamSizeLocked(db, team.id));
  const composition = compositionOf(rules, facts, held, sizeLocked)!;
  const { findings } = composition;
  const shown = dto.accept ?? [];
  const takes = (found: TeamRuleFinding) =>
    isLeftToAccept(found) && shown.some((sent) => isAsShown(found, sent));
  const breaking = findings.filter((found) => found.status === 'breaks' && !found.accepted);
  // One rule per kind (`teamRulesOf`): the finding's own rule, by its kind.
  const ruleOf = (found: TeamRuleFinding) => rules.find((rule) => rule.kind === found.kind)!;
  const accepts = findings.filter(takes).map((found) => {
    const keys = acceptanceKeysOf(ruleOf(found), facts);
    return {
      kind: found.kind,
      status: found.status,
      roster_key: keys.rosterKey,
      rule_key: keys.ruleKey,
      accepted_by_user_id: userId,
    };
  });
  const refused = breaking.some((found) => !takes(found));
  return { accepts, composition, breaking: refused ? breaking : [] };
}
