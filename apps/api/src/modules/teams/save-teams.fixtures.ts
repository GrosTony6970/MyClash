import type { ChainResult } from '../../common/testing/supabase-chain';
import {
  refused,
  rosterIs,
  rosterWrite,
  sizeRefusal,
  violates,
  writeAcceptances,
  type Member,
  type RosterTables,
} from './roster-write.fixtures';

/**
 * `save_teams` played on seeded rows, as 0346 defines it: its steps in their order, its refusals with
 * their words, and nothing left of a call it refuses. The rosters go through the double of the roster
 * write, as the real one's go through the real one. The real function is held by the cascade probe
 * (`scripts/lib/save-teams-probe.mjs`).
 */

type Row = Record<string, unknown>;
type Element = Row & { id: string; isNew: boolean };

const taken = (key: string) =>
  violates('23505', `duplicate key value violates unique constraint "${key}"`);

/** 0281's column and check on a team's name: 1 to 120 characters once trimmed. */
function nameRefusal(name: unknown): ChainResult | null {
  if (typeof name !== 'string') {
    return violates(
      '23502',
      'null value in column "name" of relation "teams" violates not-null constraint',
    );
  }
  const { length } = name.trim();
  return length >= 1 && length <= 120
    ? null
    : violates(
        '23514',
        'new row for relation "teams" violates check constraint "teams_name_filled"',
      );
}

/** What steps 5 to 7 meet in an element by itself: its name, members that are no list, a new team's size. */
function elementRefusal(element: Element): ChainResult | null {
  const name = element.isNew || 'name' in element ? nameRefusal(element['name']) : null;
  if (name) return name;
  if ('members' in element && !Array.isArray(element['members'])) {
    return violates('22023', 'cannot call jsonb_to_recordset on a non-array');
  }
  return element.isNew ? sizeRefusal(element['size']) : null;
}

/** Steps 2 to 4: a team not of the Tournament, a roster that is not the one read, the cap. */
function refusalOf(
  tournament: Row,
  elements: readonly Element[],
  teams: Row[],
): ChainResult | null {
  const rowOf = ({ id }: Element) =>
    teams.find((row) => row['id'] === id && row['tournament_id'] === tournament['id']);
  const existing = elements.filter((element) => !element.isNew);
  const gone = existing.find((element) => !rowOf(element));
  if (gone) return refused('team_not_found: not of the Tournament', { teamId: gone.id });
  const stale = existing
    .filter((element) => ['members', 'accepts', 'expected'].some((key) => key in element))
    .find((element) => {
      const read = element['expected'] as { size?: number; members?: Member[] } | undefined;
      return !rosterIs(rowOf(element)!, read?.size, read?.members);
    });
  if (stale) return refused('team_changed: not the one read', { teamId: stale.id });
  const added = elements.length - existing.length;
  const cap = (tournament['max_participants'] ?? null) as number | null;
  const inCount = teams.filter(
    (row) => row['tournament_id'] === tournament['id'] && (row['out_status'] ?? null) === null,
  ).length;
  return added > 0 && cap !== null && inCount + added > cap
    ? refused('teams_full: do not fit under the cap', { inCount, new: added, cap })
    : null;
}

/** 0281's two unique keys, on the names and slugs as the call leaves them. */
function keyRefusal(teams: readonly Row[]): ChainResult | null {
  const twice = (values: string[]) => new Set(values).size !== values.length;
  if (twice(teams.map((row) => String(row['name']).toLowerCase()))) {
    return taken('teams_tournament_name_key');
  }
  return twice(teams.map((row) => String(row['slug']))) ? taken('teams_tournament_slug_key') : null;
}

/** Steps 5 and 7: the names, colours and seeds, then the new teams. */
function writeTeams(tournament: Row, elements: readonly Element[], teams: Row[]) {
  for (const element of elements) {
    const { id, name, slug, size, color, seed } = element;
    if (element.isNew) {
      const row = { id, tournament_id: tournament['id'], name, slug, size, team_slots: [] };
      teams.push({ ...row, color: color ?? null, seed: seed ?? null, out_status: null });
      continue;
    }
    const row = teams.find((team) => team['id'] === id)!;
    for (const key of ['name', 'color', 'seed']) if (key in element) row[key] = element[key];
  }
}

type SaveRoster = (args: Row) => ChainResult;
const rosterArgs = (element: Element, members: Member[]) => ({
  p_team_id: element.id,
  p_size: element['size'],
  p_members: members,
  p_ratings: element['ratings'] ?? [],
  p_accepts: element['accepts'] ?? [],
});

/** Steps 6 and 8: whoever leaves leaves first, then each roster whole, or its acceptances alone. */
function writeRosters(
  elements: readonly Element[],
  tables: RosterTables,
  saveRoster: SaveRoster,
): ChainResult | null {
  for (const element of elements.filter((sent) => 'members' in sent)) {
    const row = tables.teams.find((team) => team['id'] === element.id)!;
    const live = (row['team_slots'] as Member[]).map((slot) => slot.person_id);
    const members = element['members'] as Member[];
    if (live.every((person) => members.some((m) => m.person_id === person))) continue;
    const stay = members.filter((member) => live.includes(member.person_id));
    const first = saveRoster({ ...rosterArgs(element, stay), p_ratings: [], p_accepts: [] });
    if (first.error) return first;
  }
  for (const element of elements) {
    const args = rosterArgs(element, (element['members'] ?? []) as Member[]);
    if (!('members' in element)) {
      writeAcceptances(element.id, args, tables.exceptions);
      continue;
    }
    const last = saveRoster(args);
    if (last.error) return last;
  }
  return null;
}

export function teamsWrite(
  tables: RosterTables,
  slotOf: (personId: string, position: number | null, captain: boolean) => Row,
) {
  const saveRoster = rosterWrite(tables, slotOf);
  const changed = [tables.teams, tables.ratings, tables.exceptions];
  let made = 0;

  function write(args: Row): ChainResult {
    const tournament = tables.tournaments.find((row) => row['id'] === args['p_tournament_id']);
    if (tournament?.['entrant_kind'] !== 'team') return refused('teams_not_team: another kind', {});
    const elements = (args['p_teams'] as Row[]).map((sent): Element => {
      const isNew = sent['id'] === undefined;
      return { ...sent, id: isNew ? `team-new-${(made += 1)}` : String(sent['id']), isNew };
    });
    const refusal =
      refusalOf(tournament, elements, tables.teams) ??
      elements.map(elementRefusal).find((found) => found !== null);
    if (refusal) return refusal;
    writeTeams(tournament, elements, tables.teams);
    const failed = keyRefusal(tables.teams) ?? writeRosters(elements, tables, saveRoster);
    return failed ?? { data: elements.map((element) => element.id) as never, error: null };
  }

  return (args: Row): ChainResult => {
    const before = changed.map((rows) => structuredClone(rows));
    const answer = write(args);
    if (answer.error) {
      for (const [at, rows] of changed.entries()) rows.splice(0, rows.length, ...before[at]!);
    }
    return answer;
  };
}
