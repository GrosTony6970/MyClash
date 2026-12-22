/**
 * A people draft in the personal export (slice S6, rulings 1053, 1061; Art. 15(4)). Léa is in Marie's
 * open draft: her export says her own entry and nobody else's. Marie wrote drafts of people: her
 * export says each draft, and nobody in it.
 */
import { describe, expect, it } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { SubjectExportService } from './subject-export.service';
import { scrubExported } from './subject-export.scrub';

const DRAFTS = 'organizer_ai_assistant_drafts';
type Files = Map<string, { rows: SupabaseRow[]; tables: string[] }>;
type Internals = Record<string, (...args: unknown[]) => unknown>;

/** The bundle's files for one subject, by the address the auth server confirmed (null: none). */
async function bundle(address: string | null, written: SupabaseRow[], holding: SupabaseRow[]) {
  const db = mockSupabase({
    [DRAFTS]: { data: holding, error: null },
    global_persons: { rows: [] },
    persons: { rows: [] },
    matches: { rows: [] },
  });
  const data = { id: 'u-1', email: 'lea@example.com', email_confirmed_at: address && '2026-01-01' };
  const getAuthAdminUser = async () => ({ ok: true, status: 200, data, detail: null });
  const service = new SubjectExportService({ ...db, getAuthAdminUser } as never);
  const internals = service as unknown as Internals;
  internals['fetchDirect'] = async (table) => (table === DRAFTS ? written : []);
  internals['fetchOwnMatches'] = async () => [];
  internals['fetchByMatch'] = async () => [];
  let packed: Files = new Map();
  internals['pack'] = (_uid, _anchors, files) => {
    packed = files as Files;
    return { filename: 'x.zip', buffer: Buffer.alloc(0) };
  };
  await service.buildBundle('u-1');
  return packed;
}

describe('the export of a person an open draft holds', () => {
  const draft = {
    created_at: '2026-12-20T09:00:00Z',
    events: { name: 'Lyon Open' },
    people_emails: ['paul@example.com', 'lea@example.com'],
    proposed_actions_json: [
      {
        kind: 'add_people',
        people: [
          { givenName: 'Paul', familyName: 'Blanc', hasEmail: true },
          { givenName: 'Léa', familyName: 'Roux', hasEmail: true },
        ],
      },
    ],
  };

  it('has her entry in events.csv, and no word of the other people', async () => {
    const files = await bundle('lea@example.com', [], [draft]);

    expect(files.get('events.csv')).toEqual({
      tables: [DRAFTS],
      rows: [
        {
          _table: DRAFTS,
          event: 'Lyon Open',
          created_at: '2026-12-20T09:00:00Z',
          given_name: 'Léa',
          family_name: 'Roux',
          club: null,
          hema_ratings_id: null,
          email: 'lea@example.com',
        },
      ],
    });
    expect(JSON.stringify([...files])).not.toMatch(/paul|blanc/i);
  });

  it('has none without a proven address', async () => {
    expect([...(await bundle(null, [], [draft])).keys()]).toEqual([]);
  });
});

describe('the export of the organiser who wrote the draft', () => {
  const row = (draft_type: string) => ({
    id: `d-${draft_type}`,
    event_id: 'e-1',
    draft_type,
    status: 'ready',
    created_at: '2026-12-20T09:00:00Z',
    prompt: 'Claude proposed: add_people',
    summary: 'Adds Léa Roux',
    error: 'The email of Léa Roux is not an address',
    validation_state: { ok: false, errors: ['The email of Léa Roux is not an address'] },
    proposed_actions_json: [{ kind: 'add_people', people: [{ givenName: 'Léa' }] }],
    people_emails: ['lea@example.com'],
    // A column the table gains one day: left out until somebody names it.
    people_notes: ['Léa is left-handed'],
  });

  it.each([
    'people_add',
    'registrations_add',
    'registrations_remove',
    'pool_round_draw',
    'referee_roster',
    'pool_crew',
    'referee_auto_assign',
    'referee_lock',
    'teams_save',
    'team_delete',
    'team_draw',
  ])('a %s draft keeps its type, dates and outcome, and loses its people', async (type) => {
    const files = await bundle(null, [row(type)], []);
    expect(files.get('ai.csv')?.rows).toEqual([
      {
        _table: DRAFTS,
        id: `d-${type}`,
        event_id: 'e-1',
        draft_type: type,
        status: 'ready',
        created_at: '2026-12-20T09:00:00Z',
      },
    ]);
  });

  it('a draft that names nobody stays whole, and so does a row of another table', () => {
    expect(scrubExported(DRAFTS, [row('pool_plan')])).toEqual([row('pool_plan')]);
    expect(scrubExported(DRAFTS, [row('referee_unlock')])).toEqual([row('referee_unlock')]);
    expect(scrubExported('follows', [{ id: 'f-1', error: 'x' }])).toEqual([
      { id: 'f-1', error: 'x' },
    ]);
  });
});
