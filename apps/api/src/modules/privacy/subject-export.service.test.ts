import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { SubjectExportService, rowsToCsv } from './subject-export.service';
import { scrubRows } from './subject-export.scrub';
import { HEADER_ROW } from '../exports/hema-ratings-format';
import { SUBJECT_EXPORT_TABLES, SUBJECT_EXPORT_EXCLUDED_TABLES } from './subject-export.tables';

/** The double, with an account server that knows the subject and no confirmed address (1276). */
const withAccount = (db: object) =>
  ({
    ...db,
    getAuthAdminUser: async () => ({ ok: true, status: 200, data: { id: 'u-1' }, detail: null }),
  }) as never;

describe('rowsToCsv', () => {
  it('unions the header across heterogeneous rows', () => {
    // Several tables share one bundle file, so a header taken from the first
    // row alone would silently drop the other table's columns.
    const csv = rowsToCsv([
      { _table: 'a', x: 1 },
      { _table: 'b', y: 2 },
    ]);
    expect(csv.split('\n')[0]).toBe('_table,x,y');
    expect(csv).toContain('a,1,');
    expect(csv).toContain('b,,2');
  });

  it('quotes cells containing separators, quotes or newlines', () => {
    const csv = rowsToCsv([{ notes: 'a,b "c"\nd' }]);
    expect(csv).toContain('"a,b ""c""\nd"');
  });

  it('renders null and undefined as empty, not as the string "null"', () => {
    const csv = rowsToCsv([{ a: null, b: undefined, c: 0 }]);
    expect(csv.trim().split('\n')[1]).toBe(',,0');
  });

  it('serialises nested objects as JSON rather than [object Object]', () => {
    const csv = rowsToCsv([{ payload: { nested: true } }]);
    expect(csv).toContain('{""nested"":true}');
  });

  it('neutralises spreadsheet formulas planted by someone else', () => {
    // `notes` on a roster row is written by an ORGANISER, not the subject, so a
    // planted formula would execute when the subject opens their own export.
    for (const lead of ['=', '+', '-', '@']) {
      const csv = rowsToCsv([{ notes: `${lead}cmd|' /c calc'!A1` }]);
      expect(csv, lead).toContain(`'${lead}cmd`);
    }
  });

  it('always emits a header row, unlike the HEMA Ratings exporter', () => {
    // Guards the reason rowsToCsv is not toCsv: that one ships HEADER_ROW=false
    // because HEMA Ratings' importer wants a headerless file. Consolidating them
    // would silently strip the header from every file in this bundle.
    expect(HEADER_ROW).toBe(false);
    expect(rowsToCsv([{ a: 1 }]).split('\n')[0]).toBe('a');
  });
});

describe('scrubRows (exported audit payloads)', () => {
  it('removes a third party’s contact details from the subject’s own audit rows', () => {
    // Art. 15(4): the subject's copy must not adversely affect others' rights.
    // An organiser's payload embeds the whole roster row they edited.
    const [row] = scrubRows([
      {
        id: 'a1',
        action: 'person.update',
        payload_json: { person: { given_name: 'Jean', email: 'other@example.com' } },
      },
    ]);
    const person = (row!['payload_json'] as { person: Record<string, unknown> }).person;

    expect(person['email']).toBe('[redacted]');
    // The action record stays intelligible: names are public-record data here.
    expect(person['given_name']).toBe('Jean');
    expect(row!['action']).toBe('person.update');
  });

  it('leaves a payload-free audit row untouched', () => {
    const [row] = scrubRows([{ id: 'a1', action: 'login', payload_json: null }]);
    expect(row!['payload_json']).toBeNull();
  });
});

describe('subject table census', () => {
  it('treats workshop_enrollments.user_id as a persons.id, not an auth uid', () => {
    // THE trap. Guests carry a persons.id with no account, so reading this as a
    // uid exports nothing — and reading some other persons.id as a uid would
    // export a different person's rows. Both failures are silent.
    const reach = SUBJECT_EXPORT_TABLES['workshop_enrollments']?.reaches.find(
      (r) => r.column === 'user_id',
    );
    expect(reach?.reach).toBe('person');
  });

  it('reaches league standing through the global_person_id column', () => {
    // `fighters` became `global_persons` in 0023, but these two columns kept the
    // old NAME while their siblings were renamed.
    for (const table of ['league_rankings', 'league_tournament_results']) {
      const reaches = SUBJECT_EXPORT_TABLES[table]?.reaches;
      expect(reaches?.[0]?.column, `${table}`).toBe('global_person_id');
      expect(reaches?.[0]?.reach).toBe('global_person');
    }
  });

  it("reaches the subject's referee duties by their GLOBAL person (0063), not an event person", () => {
    const reach = SUBJECT_EXPORT_TABLES['referee_assignments']?.reaches.find(
      (r) => r.column === 'person_id',
    );
    expect(reach?.reach).toBe('global_person');
    // matches.referee_id is gone (0209): a refereed bout comes from the duties.
    expect(SUBJECT_EXPORT_TABLES['matches']?.reaches.some((r) => r.column === 'referee_id')).toBe(
      false,
    );
  });

  it('exports the bouts the subject refereed: a bout duty, and every bout of a Pool duty', async () => {
    // The event persons.id ('p-1') and the global id ('gp-1') differ on purpose: the duties
    // carry the global one, and reading them by the event one found nothing.
    const supabase = mockSupabase({
      global_persons: { rows: [{ id: 'gp-1', claimed_by_user_id: 'u-1' }] },
      persons: { rows: [{ id: 'p-1', claimed_by_user_id: 'u-1', global_person_id: 'gp-1' }] },
      registrations: { rows: [] },
      team_slots: { rows: [] },
      referee_assignments: {
        rows: [
          { id: 'ra-1', person_id: 'gp-1', match_id: 'm-bout', pool_id: null },
          { id: 'ra-2', person_id: 'gp-1', match_id: null, pool_id: 'pool-1' },
          { id: 'ra-3', person_id: 'gp-other', match_id: 'm-not-mine', pool_id: null },
        ],
      },
      matches: {
        rows: [
          { id: 'm-bout', pool_id: null, scorekeeper_user_id: null },
          { id: 'm-p1', pool_id: 'pool-1', scorekeeper_user_id: null },
          { id: 'm-p2', pool_id: 'pool-1', scorekeeper_user_id: null },
          { id: 'm-not-mine', pool_id: 'pool-9', scorekeeper_user_id: null },
        ],
      },
    });
    const service = new SubjectExportService(withAccount(supabase));
    const anchors = await (
      service as unknown as { resolveAnchors: (uid: string) => Promise<{ matchIds: string[] }> }
    ).resolveAnchors('u-1');
    expect([...anchors.matchIds].sort()).toEqual(['m-bout', 'm-p1', 'm-p2']);
  });

  it('exports every bout of a team whose row names the subject, live or retired (call 14)', async () => {
    const supabase = mockSupabase({
      global_persons: { rows: [{ id: 'gp-1', claimed_by_user_id: 'u-1' }] },
      persons: { rows: [{ id: 'p-1', claimed_by_user_id: 'u-1', global_person_id: 'gp-1' }] },
      registrations: { rows: [] },
      referee_assignments: { rows: [] },
      team_slots: {
        rows: [
          { id: 's-1', team_id: 't-red', person_id: 'p-1', retired_at: null },
          { id: 's-2', team_id: 't-blue', person_id: 'p-1', retired_at: '2026-11-01T00:00:00Z' },
          { id: 's-3', team_id: 't-other', person_id: 'p-other', retired_at: null },
        ],
      },
      matches: {
        rows: [
          { id: 'm-red', red_team_id: 't-red', blue_team_id: 't-x', scorekeeper_user_id: null },
          { id: 'm-blue', red_team_id: 't-y', blue_team_id: 't-blue', scorekeeper_user_id: null },
          { id: 'm-other', red_team_id: 't-other', blue_team_id: 't-z', scorekeeper_user_id: null },
        ],
      },
    });
    const service = new SubjectExportService(withAccount(supabase));
    const anchors = await (
      service as unknown as { resolveAnchors: (uid: string) => Promise<{ matchIds: string[] }> }
    ).resolveAnchors('u-1');
    expect([...anchors.matchIds].sort()).toEqual(['m-blue', 'm-red']);
    expect(selectsFor(supabase.from, 'team_slots')).toEqual(['team_id']);
    expect(filtersFor(supabase.from, 'team_slots', 'in')).toEqual([['person_id', ['p-1']]]);
    expect(filtersFor(supabase.from, 'matches', 'in')).toEqual(
      expect.arrayContaining([
        ['red_team_id', ['t-red', 't-blue']],
        ['blue_team_id', ['t-red', 't-blue']],
      ]),
    );
  });

  it('exports when the subject was ticked present in a Workshop session (rulings 548, 549)', async () => {
    // Who was in the room is hidden from the web and left out of the Event archive, and it is
    // the subject's own: their export carries it, read whole.
    const supabase = mockSupabase({
      workshop_enrollments: {
        rows: [
          {
            id: 'b-mine',
            user_id: 'p-1',
            status: 'confirmed',
            checked_in_at: '2026-11-14T08:12:00Z',
            check_in_source: 'desk',
          },
          { id: 'b-theirs', user_id: 'p-other', status: 'confirmed', checked_in_at: null },
        ],
      },
    });
    const service = new SubjectExportService(supabase as never);
    const fetchDirect = (
      service as unknown as {
        fetchDirect: (table: string, spec: unknown, anchors: unknown) => Promise<unknown[]>;
      }
    ).fetchDirect.bind(service);

    const rows = await fetchDirect(
      'workshop_enrollments',
      SUBJECT_EXPORT_TABLES['workshop_enrollments'],
      {
        uid: 'u-1',
        globalPersonIds: [],
        personIds: ['p-1'],
        registrationIds: [],
        matchIds: [],
      },
    );

    expect(rows).toEqual([
      expect.objectContaining({
        id: 'b-mine',
        checked_in_at: '2026-11-14T08:12:00Z',
        check_in_source: 'desk',
      }),
    ]);
    // The double ignores projections: only this holds that the read takes every column.
    expect(selectsFor(supabase.from, 'workshop_enrollments')).toContain('*');
  });

  it.each([
    ['global_persons', { id: 'gp-1', claimed_by_user_id: 'u-1' }, { id: 'gp-other' }],
    ['persons', { id: 'p-1', claimed_by_user_id: 'u-1' }, { id: 'p-other' }],
  ])('exports the short text of the big screen, on %s (ruling 1825)', async (table, own, other) => {
    // The Fighter's own on the profile, the organiser's on the Event's Person: both are about her.
    const supabase = mockSupabase({
      [table]: {
        rows: [
          { ...own, presentation_text: 'Never late.' },
          { ...other, presentation_text: 'Of somebody else' },
        ],
      },
    });
    const service = new SubjectExportService(supabase as never);
    const fetchDirect = (
      service as unknown as {
        fetchDirect: (table: string, spec: unknown, anchors: unknown) => Promise<unknown[]>;
      }
    ).fetchDirect.bind(service);

    const rows = await fetchDirect(table, SUBJECT_EXPORT_TABLES[table], {
      uid: 'u-1',
      globalPersonIds: ['gp-1'],
      personIds: ['p-1'],
      registrationIds: [],
      matchIds: [],
    });

    expect(rows).toEqual([expect.objectContaining({ presentation_text: 'Never late.' })]);
    // The double ignores projections: only this holds that the read takes every column.
    expect(selectsFor(supabase.from, table)).toContain('*');
  });

  it.each([
    'event_referees',
    'event_referee_days',
    'event_referee_tournaments',
    'event_instructors',
  ])("exports the subject's %s rows, keyed by their GLOBAL person", async (table) => {
    // The event persons.id ('p-1') and the global id ('gp-1') differ on purpose: these rows
    // carry the global one (0062, 0077, 0099), and reading them by the event one found nothing.
    const supabase = mockSupabase({
      [table]: {
        rows: [
          { id: `${table}-mine`, person_id: 'gp-1' },
          { id: `${table}-theirs`, person_id: 'gp-other' },
        ],
      },
    });
    const service = new SubjectExportService(supabase as never);
    const fetchDirect = (
      service as unknown as {
        fetchDirect: (
          table: string,
          spec: unknown,
          anchors: unknown,
        ) => Promise<Array<{ id: string }>>;
      }
    ).fetchDirect.bind(service);
    const rows = await fetchDirect(table, SUBJECT_EXPORT_TABLES[table], {
      uid: 'u-1',
      globalPersonIds: ['gp-1'],
      personIds: ['p-1'],
      registrationIds: [],
      matchIds: [],
    });
    expect(rows.map((row) => row.id)).toEqual([`${table}-mine`]);
  });

  it('never exports credential material', () => {
    for (const table of [
      'global_person_claim_tokens',
      'admin_user_temp_passwords',
      'fighter_ai_keys',
      'organization_ai_keys',
      'platform_ai_keys',
    ]) {
      expect(SUBJECT_EXPORT_EXCLUDED_TABLES.has(table), `${table} must not be exported`).toBe(true);
      expect(SUBJECT_EXPORT_TABLES[table]).toBeUndefined();
    }
  });

  it('does not treat inbound follows as the subject’s own data', () => {
    // Who follows the subject identifies OTHER people — Art. 15(4).
    const columns = SUBJECT_EXPORT_TABLES['follows']?.reaches.map((r) => r.column) ?? [];
    expect(columns).toContain('follower_user_id');
    expect(columns).not.toContain('followed_person_id');
  });

  it('never exports a FightBook block aimed at the subject, nor anyone’s private note', () => {
    // Who blocked the subject names someone else and tells them they were blocked — Art. 15(4).
    const blocks = SUBJECT_EXPORT_TABLES['fightbook_blocks']?.reaches.map((r) => r.column) ?? [];
    expect(blocks).toEqual(['blocker_global_person_id']);
    const notes = SUBJECT_EXPORT_TABLES['spar_private_notes']?.reaches.map((r) => r.column) ?? [];
    expect(notes).toEqual(['author_global_person_id']);
  });

  it('exports a FightBook review only to its writer, a thank-you to both, a favourite to its owner', () => {
    // An anonymous review is a row ABOUT the subject that names its writer (Art. 15(4)); a signed
    // thank-you shows its writer in the app, so both ends read it.
    const cols = (table: string) =>
      SUBJECT_EXPORT_TABLES[table]?.reaches.map((r) => r.column) ?? [];
    expect(cols('spar_anonymous_reviews')).toEqual(['author_global_person_id']);
    expect(cols('spar_thanks').sort()).toEqual([
      'author_global_person_id',
      'subject_global_person_id',
    ]);
    expect(cols('fightbook_favourites')).toEqual(['owner_global_person_id']);
  });

  it('exports a safety flag only to its reporter, and never the admin side table', () => {
    // A flag ABOUT the subject names its writer (Art. 15(4)); spar_flag_admin holds the handled
    // mark and the flagged account's id.
    const cols = SUBJECT_EXPORT_TABLES['spar_flags']?.reaches.map((r) => r.column);
    expect(cols).toEqual(['reporter_global_person_id']);
    expect(SUBJECT_EXPORT_EXCLUDED_TABLES.has('spar_flag_admin')).toBe(true);
    expect(SUBJECT_EXPORT_TABLES['spar_flag_admin']).toBeUndefined();
  });

  it("a subject's protests are in protests.csv", async () => {
    // Recorded on the subject's own bout (0276): read by the bout, as its cards are.
    const supabase = mockSupabase({
      match_events: { rows: [] },
      match_score_corrections: { rows: [] },
      match_penalties: { rows: [] },
      match_forfeits: { rows: [] },
      match_lineups: { rows: [] },
      match_orders: { rows: [] },
      match_protests: {
        rows: [
          { id: 'protest-mine', match_id: 'm-mine', registration_id: 'r-1' },
          { id: 'protest-theirs', match_id: 'm-other', registration_id: 'r-9' },
        ],
      },
    });
    const service = new SubjectExportService(supabase as never);
    const internals = service as unknown as Record<string, (...args: unknown[]) => unknown>;
    internals['resolveAnchors'] = async () => ({
      uid: 'u-1',
      globalPersonIds: [],
      personIds: [],
      registrationIds: ['r-1'],
      matchIds: ['m-mine'],
    });
    internals['fetchDirect'] = async () => [];
    internals['fetchOwnMatches'] = async () => [];
    let packed = new Map<string, { rows: Array<{ id: string }>; tables: string[] }>();
    internals['pack'] = (_uid: unknown, _anchors: unknown, files: unknown) => {
      packed = files as typeof packed;
      return { filename: 'x.zip', buffer: Buffer.alloc(0) };
    };

    await service.buildBundle('u-1');

    expect(packed.get('protests.csv')).toEqual({
      rows: [expect.objectContaining({ id: 'protest-mine' })],
      tables: ['match_protests'],
    });
    expect(selectsFor(supabase.from, 'match_protests')).toEqual(['*']);
  });

  it('exports the subject’s league standing even though the archive excludes it', () => {
    // Different question, different answer: cross-event and recomputed for an
    // event archive, but unambiguously about the person for a subject request.
    expect(SUBJECT_EXPORT_TABLES['league_rankings']).toBeDefined();
  });
});
