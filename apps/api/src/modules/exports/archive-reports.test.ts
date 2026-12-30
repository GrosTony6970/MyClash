import { describe, expect, it } from 'vitest';
import { buildTournamentReports, safeFilename } from './archive-reports';
import type { ArchiveRow, ArchiveTables } from './archive.types';

/**
 * Direct coverage for the archive's CSV reports.
 *
 * These were private methods on `ArchiveService` until the extraction, so the
 * only way to reach a round code was to stand up a mocked Supabase client,
 * export a whole event and assert on a substring — which is why the entire
 * double-elimination round-code split arrived with none.
 */

/**
 * The reports read exactly these eleven members of `ArchiveTables`. Defaulting
 * all 41 would claim a dependency that does not exist; this list IS the report
 * module's read surface, and a report that starts reading another table should
 * have to add it here. `matchRules`: the copy that says a bout is a series of
 * duels (slice 6, B10b); a bout here points at the copy of one round.
 * `matchForfeits`: a duel bout's live forfeit policy, for its ranking points.
 */
function tables(over: Partial<ArchiveTables> = {}): ArchiveTables {
  const { matches = [], ...rest } = over;
  return {
    persons: [],
    registrations: [],
    teams: [],
    phases: [],
    pools: [],
    bracketSlots: [],
    swissRounds: [],
    matchRules: [{ id: 'rules-1', ruleset_config: {} }],
    matchForfeits: [],
    exchanges: [],
    ...rest,
    matches: matches.map((match) => ({ match_rules_id: 'rules-1', ...match })),
  } as ArchiveTables;
}

const TOURNAMENT: ArchiveRow = { id: 't-1', name: 'Longsword Open', weapon: 'longsword' };

/** The `round_code` column of every data row in `matchesCsv`. */
function roundCodes(csv: string): string[] {
  return csv
    .split('\n')
    .slice(1)
    .map((line) => line.split(',')[1] ?? '');
}

describe('round codes', () => {
  it('numbers a pool from its sort_order and keeps the label’s trailing match number', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        pools: [{ id: 'pool-1', sort_order: 0 }],
        // The stored label is compound; only its trailing M<n> belongs in the code.
        matches: [
          { id: 'm-1', phase_id: 'ph-1', pool_id: 'pool-1', match_number_label: 'L1-PA-M3' },
        ],
      }),
    );

    expect(roundCodes(reports.matchesCsv)).toEqual(['LSW-P1-M3']);
  });

  it('labels a single-elim round by how many fighters remain', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        phases: [
          { id: 'ph-1', tournament_id: 't-1', type: 'bracket', config_json: { bracketSize: 8 } },
        ],
        bracketSlots: [
          { id: 'bs-1', round: 1 },
          { id: 'bs-2', round: 2 },
          { id: 'bs-3', round: 3 },
        ],
        matches: [
          { id: 'm-1', phase_id: 'ph-1', bracket_slot_id: 'bs-1', match_number_label: 1 },
          { id: 'm-2', phase_id: 'ph-1', bracket_slot_id: 'bs-2', match_number_label: 2 },
          { id: 'm-3', phase_id: 'ph-1', bracket_slot_id: 'bs-3', match_number_label: 3 },
        ],
      }),
    );

    expect(roundCodes(reports.matchesCsv)).toEqual(['LSW-B-QF-M1', 'LSW-B-SF-M2', 'LSW-B-F-M3']);
  });

  it('keeps a double-elim bracket’s three last rounds apart', () => {
    // The defect `computeRoundCodes` documents: without the WB/LB split off
    // `config_json`, an archived double-elim exports single-elim labels and the
    // winners final, the grand final and the reset stop being distinguishable.
    // `mainBracketSize` (not `bracketSize`) is the double-elim spelling.
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        phases: [
          {
            id: 'ph-1',
            tournament_id: 't-1',
            type: 'double_elim',
            config_json: { mainBracketSize: 8, wbRounds: 3, lbRounds: 4 },
          },
        ],
        bracketSlots: [
          { id: 'bs-wbf', round: 3 },
          { id: 'bs-lb1', round: 4 },
          { id: 'bs-gf', round: 8 },
          { id: 'bs-gfr', round: 9 },
        ],
        matches: [
          { id: 'm-1', phase_id: 'ph-1', bracket_slot_id: 'bs-wbf', match_number_label: 1 },
          { id: 'm-2', phase_id: 'ph-1', bracket_slot_id: 'bs-lb1', match_number_label: 2 },
          { id: 'm-3', phase_id: 'ph-1', bracket_slot_id: 'bs-gf', match_number_label: 3 },
          { id: 'm-4', phase_id: 'ph-1', bracket_slot_id: 'bs-gfr', match_number_label: 4 },
        ],
      }),
    );

    const codes = roundCodes(reports.matchesCsv);
    expect(codes).toEqual(['LSW-B-WBF-M1', 'LSW-B-LB1-M2', 'LSW-B-GF-M3', 'LSW-B-GFR-M4']);
    // The point of the split, stated as the property rather than the strings:
    // exactly one of these is the grand final.
    expect(new Set(codes).size).toBe(4);
    expect(codes.filter((code) => code.includes('-GF-'))).toHaveLength(1);
  });

  it('numbers a swiss match by its round', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'swiss' }],
        swissRounds: [{ id: 'sr-1', round_number: 3 }],
        matches: [{ id: 'm-1', phase_id: 'ph-1', swiss_round_id: 'sr-1', match_number_label: 2 }],
      }),
    );

    expect(roundCodes(reports.matchesCsv)).toEqual(['LSW-S3-M2']);
  });

  it('falls back to the first three letters of an unknown weapon', () => {
    const reports = buildTournamentReports(
      { ...TOURNAMENT, weapon: 'Dussack' },
      tables({
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        pools: [{ id: 'pool-1', sort_order: 1 }],
        matches: [{ id: 'm-1', phase_id: 'ph-1', pool_id: 'pool-1', match_number_label: 1 }],
      }),
    );

    expect(roundCodes(reports.matchesCsv)).toEqual(['DUS-P2-M1']);
  });

  it("starts with the Tournament's name when it has no weapon (ruling 1090)", () => {
    const reports = buildTournamentReports(
      { ...TOURNAMENT, name: 'Sabre Open', weapon: null },
      tables({
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        pools: [{ id: 'pool-1', sort_order: 0 }],
        matches: [{ id: 'm-1', phase_id: 'ph-1', pool_id: 'pool-1', match_number_label: 1 }],
      }),
    );

    expect(roundCodes(reports.matchesCsv)).toEqual(['SAB-P1-M1']);
  });
});

describe('spreadsheet safety', () => {
  const withFighters = (given: string, family: string) =>
    buildTournamentReports(
      TOURNAMENT,
      tables({
        persons: [{ id: 'p-1', given_name: given, family_name: family }],
        registrations: [{ id: 'r-1', tournament_id: 't-1', person_id: 'p-1' }],
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        matches: [
          {
            id: 'm-1',
            phase_id: 'ph-1',
            status: 'completed',
            red_registration_id: 'r-1',
            match_number_label: 1,
          },
        ],
      }),
    );

  it('neutralises a name a spreadsheet would evaluate as a formula', () => {
    // An organiser opens this file. The name is written by someone else.
    const reports = withFighters('=cmd|’ /C calc’!A0', 'Attacker');

    expect(reports.resultsCsv).toContain(`"'=cmd|’ /C calc’!A0 Attacker"`);
    expect(reports.rankingsCsv).toContain(`"'=cmd|’ /C calc’!A0 Attacker"`);
    // Never the bare form — an unquoted apostrophe is dropped by Excel and the
    // formula fires anyway.
    expect(reports.resultsCsv).not.toContain(`'=cmd|’ /C calc’!A0 Attacker,`);
  });

  it.each(['+1-800-SCAM', '-2+3', '@SUM(A1)'])('neutralises a leading %s', (given) => {
    expect(withFighters(given, 'Fighter').resultsCsv).toContain(`"'${given} Fighter"`);
  });

  it('quotes a name carrying a comma or a quote instead of breaking the row', () => {
    const reports = withFighters('Bob', 'Club, "Jr."');

    expect(reports.resultsCsv).toContain('"Bob Club, ""Jr."""');
    // One header + one data row: the comma did not split the row.
    expect(reports.resultsCsv.split('\n')).toHaveLength(2);
  });

  it('leaves a plain negative number alone so the column still sums', () => {
    // FORMULA_LEAD matches `-`, PLAIN_NUMBER exempts it. Reached here through a
    // label rather than a name, since that is where a bare number lands.
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        matches: [{ id: 'm-1', phase_id: 'ph-1', match_number_label: '-3' }],
      }),
    );

    expect(reports.matchesCsv).toContain(',-3,');
  });
});

describe('rankings', () => {
  it('orders by wins, then points for, then points against ascending', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        persons: [
          { id: 'p-1', given_name: 'Ada', family_name: 'One' },
          { id: 'p-2', given_name: 'Bo', family_name: 'Two' },
          { id: 'p-3', given_name: 'Cy', family_name: 'Three' },
          { id: 'p-4', given_name: 'Di', family_name: 'Four' },
        ],
        registrations: [
          { id: 'r-1', tournament_id: 't-1', person_id: 'p-1' },
          { id: 'r-2', tournament_id: 't-1', person_id: 'p-2' },
          { id: 'r-3', tournament_id: 't-1', person_id: 'p-3' },
          { id: 'r-4', tournament_id: 't-1', person_id: 'p-4' },
        ],
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        matches: [
          {
            id: 'm-1',
            phase_id: 'ph-1',
            status: 'completed',
            red_registration_id: 'r-1',
            blue_registration_id: 'r-2',
            red_score: 5,
            blue_score: 3,
            winner_registration_id: 'r-1',
          },
          {
            id: 'm-2',
            phase_id: 'ph-1',
            status: 'completed',
            red_registration_id: 'r-3',
            blue_registration_id: 'r-4',
            red_score: 5,
            blue_score: 1,
            winner_registration_id: 'r-3',
          },
        ],
      }),
    );

    // r-3 and r-1 both won with 5 points for; r-3 conceded 1 against r-1's 3.
    // r-2 and r-4 both lost; r-2 scored 3 to r-4's 1.
    expect(reports.rankingsCsv.split('\n').slice(1)).toEqual([
      '1,Cy Three,1,5,1',
      '2,Ada One,1,5,3',
      '3,Bo Two,0,3,5',
      '4,Di Four,0,1,5',
    ]);
  });

  it('ranks a win above more points', () => {
    // Bo won with 1 point; Ada lost with 4. A table read by points alone would put Ada first.
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        persons: [
          { id: 'p-1', given_name: 'Ada', family_name: 'One' },
          { id: 'p-2', given_name: 'Bo', family_name: 'Two' },
        ],
        registrations: [
          { id: 'r-1', tournament_id: 't-1', person_id: 'p-1' },
          { id: 'r-2', tournament_id: 't-1', person_id: 'p-2' },
        ],
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        matches: [
          {
            id: 'm-1',
            phase_id: 'ph-1',
            status: 'completed',
            red_registration_id: 'r-1',
            blue_registration_id: 'r-2',
            red_score: 4,
            blue_score: 1,
            winner_registration_id: 'r-2',
          },
        ],
      }),
    );

    expect(reports.rankingsCsv.split('\n').slice(1)).toEqual(['1,Bo Two,1,1,4', '2,Ada One,0,4,1']);
  });

  it('ignores a match that is not completed', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        persons: [{ id: 'p-1', given_name: 'Ada', family_name: 'One' }],
        registrations: [{ id: 'r-1', tournament_id: 't-1', person_id: 'p-1' }],
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        matches: [
          {
            id: 'm-1',
            phase_id: 'ph-1',
            status: 'in_progress',
            red_registration_id: 'r-1',
            blue_registration_id: 'r-2',
            red_score: 5,
            winner_registration_id: 'r-1',
          },
        ],
      }),
    );

    expect(reports.rankingsCsv.split('\n').slice(1)).toEqual(['1,Ada One,0,0,0']);
  });
});

describe('names', () => {
  it('names a fighter with no name "Unknown fighter (bib N)", never the id (X2)', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        persons: [{ id: 'p-blank', given_name: '', family_name: ' ' }],
        registrations: [
          { id: 'reg-gone', tournament_id: 't-1', person_id: 'p-gone', bib_number: 12 },
          { id: 'reg-blank', tournament_id: 't-1', person_id: 'p-blank', bib_number: null },
        ],
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        matches: [
          { id: 'm-1', phase_id: 'ph-1', red_registration_id: 'reg-gone' },
          { id: 'm-2', phase_id: 'ph-1', blue_registration_id: 'reg-blank' },
        ],
      }),
    );

    expect(reports.resultsCsv).toContain(',Unknown fighter (bib 12),,');
    expect(reports.resultsCsv).toContain(',,Unknown fighter,');
    expect(reports.resultsCsv).not.toContain('reg-');
    expect(reports.rankingsCsv).not.toContain('reg-');
    expect(reports.rankingsCsv).toContain('Unknown fighter (bib 12)');
  });

  it('leaves an absent side as an empty cell', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        matches: [{ id: 'm-1', phase_id: 'ph-1', match_number_label: 1 }],
      }),
    );

    // round_code,match_label,fighter_1,fighter_2,score_1,score_2,winner,end_reason
    // match_label is the stored label as-is; the `M` prefix belongs to the code.
    expect(reports.resultsCsv.split('\n')[1]).toBe('LSW-M1,1,,,,,,');
  });

  it('names the end reason, so an empty winner cell is not ambiguous', () => {
    // The winner cell is empty for a time-out, a genuine draw AND a doubles
    // ceiling double loss. Without the reason the organiser's Excel copy cannot
    // tell them apart, and the archive loses the fact once the event is gone.
    const bout = { id: 'm-1', phase_id: 'ph-1', status: 'completed', end_reason: 'max_doubles' };
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({ phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }], matches: [bout] }),
    );

    expect(reports.resultsCsv.split('\n')[1]).toContain('max_doubles');
    expect(reports.matchesCsv.split('\n')[1]).toContain('max_doubles');
  });
});

describe('a team Tournament', () => {
  const teamTables = () =>
    tables({
      teams: [
        { id: 'tm-1', tournament_id: 't-1', name: 'Nantes' },
        { id: 'tm-2', tournament_id: 't-1', name: 'Lyon' },
        { id: 'tm-other', tournament_id: 't-2', name: 'Elsewhere' },
      ],
      phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
      matches: [
        {
          id: 'm-1',
          phase_id: 'ph-1',
          status: 'completed',
          match_number_label: 'M1',
          red_team_id: 'tm-1',
          blue_team_id: 'tm-2',
          red_score: 5,
          blue_score: 2,
          winner_team_id: 'tm-1',
        },
      ],
    });

  it('names each side and the winner by its team in the results', () => {
    const reports = buildTournamentReports(TOURNAMENT, teamTables());

    expect(reports.resultsCsv.split('\n')[1]).toBe('LSW-M1,M1,Nantes,Lyon,5,2,Nantes,');
    expect(reports.resultsCsv).not.toContain('Unknown fighter');
  });

  it('carries the team columns in the machine-readable bouts', () => {
    const reports = buildTournamentReports(TOURNAMENT, teamTables());
    const [header, row] = reports.matchesCsv.split('\n');

    expect(header).toContain('red_team_id,blue_team_id');
    expect(header).toContain('winner_team_id');
    expect(row).toContain('tm-1,tm-2');
  });

  it('ranks the teams of the Tournament, and no other', () => {
    const reports = buildTournamentReports(TOURNAMENT, teamTables());

    expect(reports.rankingsCsv.split('\n').slice(1)).toEqual(['1,Nantes,1,5,2', '2,Lyon,0,2,5']);
  });
});

describe('scoping', () => {
  it('takes matches from the tournament’s own phases and nothing else', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        phases: [
          { id: 'ph-1', tournament_id: 't-1', type: 'pool' },
          { id: 'ph-2', tournament_id: 't-2', type: 'pool' },
        ],
        matches: [
          { id: 'mine', phase_id: 'ph-1', match_number_label: 1 },
          { id: 'theirs', phase_id: 'ph-2', match_number_label: 1 },
        ],
        exchanges: [
          { id: 'ex-1', match_id: 'mine', sequence: 1 },
          { id: 'ex-2', match_id: 'theirs', sequence: 1 },
        ],
      }),
    );

    expect(reports.matchesCsv).toContain('mine');
    expect(reports.matchesCsv).not.toContain('theirs');
    // Exchanges follow the matches, so the other tournament's drop out too.
    expect(reports.exchangesCsv).toContain('ex-1');
    expect(reports.exchangesCsv).not.toContain('ex-2');
  });
});

describe('order', () => {
  it('lists bouts by phase then label, and each bout’s hits together, whatever the read order', () => {
    // An archive reads its tables by key, a random uuid: the reports make their own order.
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables({
        phases: [
          { id: 'ph-b', tournament_id: 't-1', type: 'single_elim', sort_order: 1 },
          { id: 'ph-p', tournament_id: 't-1', type: 'pool', sort_order: 0 },
        ],
        matches: [
          { id: 'f', phase_id: 'ph-b', match_number_label: 'M1' },
          { id: 'c', phase_id: 'ph-p', match_number_label: 'M10' },
          { id: 'a', phase_id: 'ph-p', match_number_label: 'M2' },
        ],
        exchanges: [
          { id: 'x4', match_id: 'c', sequence: 2 },
          { id: 'x1', match_id: 'a', sequence: 2 },
          { id: 'x3', match_id: 'c', sequence: 1 },
          { id: 'x5', match_id: 'f', sequence: 1 },
          { id: 'x2', match_id: 'a', sequence: 1 },
        ],
      }),
    );

    const firstCells = (csv: string) =>
      csv
        .split('\n')
        .slice(1)
        .map((line) => line.split(',')[0]);
    expect(firstCells(reports.matchesCsv)).toEqual(['a', 'c', 'f']);
    expect(firstCells(reports.exchangesCsv)).toEqual(['x2', 'x1', 'x3', 'x4', 'x5']);
    // A hit whose row holds no `voided` was not voided: the cell says so, never empty.
    expect(reports.exchangesCsv.split('\n')[1]?.endsWith(',false')).toBe(true);
  });
});

describe('the targets of a hit in the archive', () => {
  it('stand each under its own column', () => {
    const reports = buildTournamentReports(
      { id: 't-1', name: 'Longsword' },
      tables({
        phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
        matches: [{ id: 'a', phase_id: 'ph-1' }],
        exchanges: [
          {
            id: 'x1',
            match_id: 'a',
            sequence: 1,
            first_strike_target: 'Head',
            afterblow_target: 'Limb',
          },
        ],
      }),
    );
    const [header, row] = reports.exchangesCsv.split('\n').map((line) => line.split(','));
    expect(row![header!.indexOf('first_strike_target')]).toBe('Head');
    expect(row![header!.indexOf('afterblow_target')]).toBe('Limb');
  });
});

describe('a Tournament with no bout', () => {
  it('still emits every header row', () => {
    const reports = buildTournamentReports({ id: 't-1', name: 'Longsword' }, tables());

    expect(reports.matchesCsv.split('\n')).toHaveLength(1);
    expect(reports.matchesCsv).toContain('match_id,round_code');
    expect(reports.exchangesCsv).toContain('exchange_id,match_id');
    expect(reports.resultsCsv).toContain('round_code,match_label');
    expect(reports.rankingsCsv).toContain('rank,name');
  });
});

describe('safeFilename', () => {
  it.each([
    ['Longsword Open', 'longsword-open'],
    ['Épée & Buckler', 'p-e-buckler'],
    // The fallback fires only on a value that strips to nothing at all. A name
    // made of separators keeps them — `reports/---/matches.csv` is ugly and
    // harmless, and pinned here so it reads as known rather than as a surprise.
    ['  ---  ', '---'],
    ['', 'tournament'],
    ['???', 'tournament'],
  ])('turns %j into %j', (input, expected) => {
    expect(safeFilename(input)).toBe(expected);
  });
});
