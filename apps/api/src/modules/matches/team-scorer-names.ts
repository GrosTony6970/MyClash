import type { SupabaseClient } from '@supabase/supabase-js';
import { pagedReadOrFault } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import type { PageAnswer } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { teamRostersOf } from '../teams/team-roster-read';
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
  const bySlot = new Map<string, SlotName>();
  const namedTeams = new Set<string>();
  for (const roster of rosters) {
    for (const member of roster.members) {
      bySlot.set(member.teamSlotId, { name: member.name, removed: false });
      namedTeams.add(roster.teamId);
    }
  }
  const stamped = sheets.flatMap((sheet) =>
    sheet.hits.flatMap((hit) => [hit.redStamp.teamSlotId, hit.blueStamp.teamSlotId]),
  );
  const others = [...new Set(stamped)].filter((id): id is string => id !== null && !bySlot.has(id));
  const slots = await pagedReadOrFault('the read of team_slots', () =>
    readEveryRowInChunks<string, StampedSlot>(others, (piece, after) => {
      const query = db.from('team_slots').select(STAMPED_SLOT_SELECT).in('id', piece).order('id');
      // A to-one embed: PostgREST nests an object, the client's types say an array.
      const page = (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      return page as unknown as PromiseLike<PageAnswer<StampedSlot>>;
    }),
  );
  for (const slot of slots) bySlot.set(slot.id, lineupNameOf(slot));
  return { namedTeams, bySlot };
}
