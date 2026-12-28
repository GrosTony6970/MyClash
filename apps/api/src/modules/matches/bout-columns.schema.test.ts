import { describe, expect, it } from 'vitest';
import { buildMigrationSchema } from '../../common/testing/migration-schema';
import {
  columnsFromSelect,
  type EmbedNode,
  embedsFromSelect,
} from '../../common/testing/supabase-select-parse';
import { PRESENTABLE_SELECT } from '../presentation/presentable-bout';
import { PRESENTATION_SELECT } from '../presentation/presentation-content.service';
import { HER_CREW_BOUT_SELECT } from '../recap/cards-crew';
import { HER_BOUT_SELECT } from '../recap/fighter-reads';
import { CREW_BOUT_SELECT, ENTRY_BOUT_SELECT, TEAM_BOUT_SELECT } from '../recap/recap-reads';
import { LICE_MATCH_SELECT } from '../staff/lice-matches';
import { PRESENTED_MATCH_SELECT } from '../staff/presented-bout';
import { BOUT_RULES } from './bout-rules';
import { BOUT_COLUMNS } from './clock.service';
import { ROUND_SELECT } from './match-summaries';
import { MATCH_ROW_SELECT, ROUND_CONTEXT_SELECT } from './scoring.service';

/**
 * Does every column the reads of a bout name still EXIST?
 *
 * Migration 0232 moved a bout's engine pair into its copy of its rules: `matches` lost
 * `ruleset_code`, `ruleset_version` and `ruleset_content_hash`, and `match_rules` holds them. A read
 * that still asks a bout for one of them is refused whole by PostgREST, and every service test
 * mocks Supabase, which answers a dropped column as happily as a live one.
 *
 * `common/db-schema-conformance.test.ts` asks this of every select written as a literal. These are
 * built from constants (`.select(MATCH_ROW_SELECT)`), which its scanner skips, so this test reads
 * them through the same parser, against the same replay of the migrations.
 */

const schema = buildMigrationSchema();

/** The reads of a bout built from a constant, each as the `matches` read it is. */
const BOUT_SELECTS = {
  MATCH_ROW_SELECT,
  ROUND_CONTEXT_SELECT,
  LICE_MATCH_SELECT,
  PRESENTED_MATCH_SELECT,
  PRESENTABLE_SELECT,
  PRESENTATION_SELECT,
  ROUND_SELECT,
  BOUT_COLUMNS,
  HER_BOUT_SELECT,
  ENTRY_BOUT_SELECT,
  TEAM_BOUT_SELECT,
  CREW_BOUT_SELECT,
  HER_CREW_BOUT_SELECT,
};

/** Every embed of a select that names a column of its own, whatever its depth. */
const embedsAtAnyDepth = (nodes: readonly EmbedNode[]): EmbedNode[] =>
  nodes.flatMap((node) => [
    ...(node.columns.length > 0 ? [node] : []),
    ...embedsAtAnyDepth(node.embeds),
  ]);

/** The columns a select names that `table` does not have. Refuses a select that names none. */
function missingColumns(table: string, columns: string[], where: string): string[] {
  expect(columns, `${where} names no column on ${table}: the parser read nothing`).not.toEqual([]);
  const known = schema.columns.get(table);
  if (!known) return [`${table} (no CREATE TABLE in any migration) — ${where}`];
  return columns
    .filter((column) => !known.has(column))
    .map((column) => `${table}.${column} — ${where}`);
}

describe('the columns of a bout read', () => {
  /**
   * The replay is the test. If it silently understood nothing, every assertion below would pass on
   * an empty world — so pin the columns 0232 moved, on both sides of the move.
   */
  it('replays migrations accurately enough to be trusted', () => {
    expect(schema.columns.get('matches')).toContain('match_rules_id');
    expect(schema.columns.get('match_rules')).toContain('ruleset_code');
    expect(schema.columns.get('match_rules')).toContain('scoring_config_json');
    // Dropped by 0232. If this comes back, the DROP replay broke and every other assertion here is
    // worthless.
    expect(schema.columns.get('matches')).not.toContain('ruleset_code');
    expect(schema.columns.get('matches')).not.toContain('ruleset_version');
    expect(schema.columns.get('matches')).not.toContain('ruleset_content_hash');
  });

  it('asks a bout only for columns it has', () => {
    const missing = Object.entries(BOUT_SELECTS).flatMap(([name, select]) =>
      missingColumns('matches', columnsFromSelect(select, {}), name),
    );
    expect(
      missing,
      'a bout read names a column `matches` does not have; PostgREST 400s it and the bout is not scored',
    ).toEqual([]);
  });

  it('asks each table a bout embeds, at any depth, only for columns it has', () => {
    const missing = Object.entries(BOUT_SELECTS).flatMap(([name, select]) =>
      embedsAtAnyDepth(embedsFromSelect(select, {})).flatMap((embed) =>
        missingColumns(embed.target, embed.columns, name),
      ),
    );
    expect(missing, 'an embed names a column its table does not have').toEqual([]);
  });

  /** What says whether a bout can be presented sits inside these embeds: read, not skipped. */
  it.each([
    ['PRESENTED_MATCH_SELECT', 'tournaments', 'presentation_from'],
    ['PRESENTED_MATCH_SELECT', 'events', 'status'],
    ['PRESENTED_MATCH_SELECT', 'bracket_slots', 'position'],
    ['PRESENTABLE_SELECT', 'tournaments', 'presentation_from'],
    ['PRESENTABLE_SELECT', 'events', 'status'],
    ['PRESENTABLE_SELECT', 'bracket_slots', 'position'],
    ['PRESENTATION_SELECT', 'events', 'status'],
    ['PRESENTATION_SELECT', 'tournaments', 'presentation_from'],
    ['PRESENTATION_SELECT', 'global_persons', 'presentation_text'],
    ['ROUND_SELECT', 'bracket_slots', 'position'],
  ] as const)('checks %s down to %s.%s', (name, table, column) => {
    const embeds = embedsAtAnyDepth(embedsFromSelect(BOUT_SELECTS[name], {}));
    expect(embeds.find((embed) => embed.target === table)?.columns).toContain(column);
  });

  /**
   * The scorer reads both team sizes, which survivor counts against (slice 3 plan, S2). The mocks
   * answer any projection, so the read is pinned whole, as it is written; the hints are the
   * foreign keys the side labels already read by (`TEAM_SIDE_EMBEDS`).
   */
  it("reads the bout and both team sizes, with the bout's copy", () => {
    expect(MATCH_ROW_SELECT).toEqual(
      'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, status, winner_registration_id, winner_team_id, end_reason, red_score, blue_score, match_number_label, current_round, rounds_json, red_round_wins, blue_round_wins, awaiting_round_advance, back_in_play_at, started_at, phases(type), red_team:teams!matches_red_team_id_fkey(size), blue_team:teams!matches_blue_team_id_fkey(size), ' +
        BOUT_RULES,
    );
  });

  it('asks each team only for columns it has', () => {
    const teams = embedsFromSelect(MATCH_ROW_SELECT, {}).filter(
      (embed) => embed.target === 'teams',
    );
    expect(teams, 'MATCH_ROW_SELECT embeds both teams').toHaveLength(2);
    expect(
      teams.flatMap((team) => missingColumns('teams', team.columns, 'MATCH_ROW_SELECT')),
    ).toEqual([]);
  });

  it("asks a bout's copy only for columns it has", () => {
    const copies = embedsFromSelect(BOUT_RULES, {}).filter(
      (embed) => embed.target === 'match_rules',
    );
    expect(copies, 'BOUT_RULES embeds the copy once').toHaveLength(1);
    expect(
      missingColumns('match_rules', copies[0]!.columns, 'BOUT_RULES'),
      "the copy's embed names a column `match_rules` does not have; every scoring read of a bout 400s",
    ).toEqual([]);
  });
});
