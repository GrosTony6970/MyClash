import type { SupabaseClient } from '@supabase/supabase-js';
import { pagedReadOrFault } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import type { PageAnswer } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { teamRostersOf, type TeamRoster } from '../teams/team-roster-read';
import { lineupNameOf, type LineupSlotEmbed } from './on-piste-read';
import type { PricedSheet } from './priced-sheets';
import type { ScorerNames, SlotName } from './team-scorers';

/**
 * The names "who scored" prints (slice 4 plan, call 7). A live member's comes from the live roster
 * (`teamRostersOf`). A member who left the team, or was force-deleted, is on no live roster: her
 * name comes from her member row, read by the ids the hits stamped. Not the roster's own select:
 * referee rule 8 and the ratings read that one.
 */
const STAMPED_SLOT_SELECT = 'id, person_id, persons(given_name, family_name)';

interface StampedSlot extends Record<string, unknown> {
  id: string;
  person_id: string | null;
  persons: NonNullable<LineupSlotEmbed>['persons'];
}

/** The names of the teams of `sheets`, and of every member row their hits stamped. */
export async function scorerNamesOf(
  db: SupabaseClient,
  sheets: readonly PricedSheet[],
): Promise<ScorerNames> {
  const teamIds = [...new Set(sheets.flatMap((sheet) => [sheet.redTeamId, sheet.blueTeamId]))];
  const rosters = await pagedReadOrFault('the read of teams', () => teamRostersOf(db, { teamIds }));
  return scorerNamesFrom(db, rosters, stampedSlotIds(sheets));
}

/**
 * The names of the live members of `rosters` (already read), and of the member rows among
 * `stamped` that no roster holds. The team page passes its own roster and its own team's stamps.
 */
export async function scorerNamesFrom(
  db: SupabaseClient,
  rosters: readonly TeamRoster[],
  stamped: readonly string[],
): Promise<ScorerNames> {
  const bySlot = new Map<string, SlotName>();
  const namedTeams = new Set<string>();
  for (const roster of rosters) {
    for (const member of roster.members) {
      bySlot.set(member.teamSlotId, {
        name: member.name,
        removed: false,
        personId: member.personId,
      });
      namedTeams.add(roster.teamId);
    }
  }
  const others = stamped.filter((id) => !bySlot.has(id));
  const slots = await pagedReadOrFault('the read of team_slots', () =>
    readEveryRowInChunks<string, StampedSlot>(others, (piece, after) => {
      const query = db.from('team_slots').select(STAMPED_SLOT_SELECT).in('id', piece).order('id');
      // A to-one embed: PostgREST nests an object, the client's types say an array.
      const page = (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      return page as unknown as PromiseLike<PageAnswer<StampedSlot>>;
    }),
  );
  for (const slot of slots)
    bySlot.set(slot.id, { ...lineupNameOf(slot), personId: slot.person_id });
  return { namedTeams, bySlot };
}

/** The member rows the hits of `sheets` stamped, each once: of both teams, or of `teamId`'s. */
export function stampedSlotIds(sheets: readonly PricedSheet[], teamId?: string): string[] {
  const stamped = sheets.flatMap((sheet) =>
    sheet.hits.flatMap((hit) => [
      teamId === undefined || sheet.redTeamId === teamId ? hit.redStamp.teamSlotId : null,
      teamId === undefined || sheet.blueTeamId === teamId ? hit.blueStamp.teamSlotId : null,
    ]),
  );
  return [...new Set(stamped)].filter((id): id is string => id !== null);
}
