import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { mockSupabase, writesTo, type SupabaseRow } from '../../../common/testing/supabase-chain';
import { OrganizerAIAssistantService } from '../../organizer-ai-assistant/organizer-ai-assistant.service';
import { CsvImportService } from '../../persons/csv-import.service';
import { PersonsService } from '../../persons/persons.service';
import { applyDraft, rejectDraft } from './apply-draft';
import { assertOrgRole, caller, EVENT, getClient, id, key, ORG } from './draft-tools.test-helper';
import { resetWorld, SHOWN } from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftPeople } from './people-drafts';

/**
 * Ruling 1053, end to end on the real draft engine and the real roster owner: Marie gives Claude
 * Léa's address. It is in the draft's `people_emails` while the draft waits, and on the Event's
 * roster after her yes. It is nowhere else: not in the stored action, an answer, an audit row, a
 * log line or the report.
 */

vi.mock('../../auth/claimed-person-sync', () => ({
  freeRowOfAnotherAddress: vi.fn(),
  syncRowsOfClaimedProfile: vi.fn(),
}));

const DRAFTS = 'organizer_ai_assistant_drafts';
const DRAFT_ID = id(5);
const ADDRESS = 'lea@example.com';
const PEOPLE = [
  { givenName: 'Léa', familyName: 'Martin', email: 'Lea@example.com' },
  { givenName: 'Tom', familyName: 'Roux', club: 'Salle Test' },
  { givenName: 'Anna', familyName: 'Blanc', email: 'anna@example.org' },
];
/** Anna is on the Event already, with her address. */
const ANNA = {
  id: id(101),
  event_id: EVENT,
  given_name: 'Anna',
  family_name: 'Blanc',
  email: 'anna@example.org',
};

const FAL = {
  id: EVENT,
  slug: 'fal-2026',
  name: 'FAL 2026',
  status: 'published',
  organization_id: ORG,
  event_kind: 'standard',
  timezone: 'Europe/Paris',
  organizations: { slug: 'salle-lyon' },
};

/** The roster's owner; nobody of the list has a profile yet. */
function personsOver(supabase: never): PersonsService {
  const resolver = {
    resolveOrCreateGlobalPerson: vi.fn().mockResolvedValue({ id: 'gp', mintReason: null }),
  };
  return new PersonsService(supabase, new CsvImportService(), {} as never, resolver as never);
}

function myClash(drafts: SupabaseRow[] = []) {
  const db = mockSupabase({
    feature_flags: { rows: [{ key: 'read_only_mode', enabled: false }] },
    events: {
      rows: [FAL],
    },
    [DRAFTS]: {
      rows: drafts,
      returning: { id: DRAFT_ID, created_at: SHOWN, updated_at: SHOWN },
    },
    audit_log: { data: null, error: null },
    persons: { rows: [ANNA], returning: (row) => ({ id: `p-${String(row['given_name'])}` }) },
    clubs: { rows: [], returning: { id: id(110) } },
    tournaments: { rows: [] },
  });
  db.rpc.mockImplementation((() => ({ limit: async () => ({ data: [], error: null }) })) as never);
  const service = { ...db.service, auth: { admin: { oauth: { getClient } } } };
  const supabase = { service } as never;
  const orgs = { assertOrgRole } as never;
  const none = {} as never;
  const assistant = new OrganizerAIAssistantService(
    supabase,
    none,
    orgs,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    personsOver(supabase),
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
  );
  return { db, deps: { supabase, orgs, assistant, confirmKey: key } as never };
}

type World = ReturnType<typeof myClash>;
/** Every text the server logged. */
const logged: unknown[] = [];
const expectNoAddress = (value: unknown) => expect(JSON.stringify(value)).not.toMatch(/@/);
const apartFrom = (row: unknown, ...columns: string[]) =>
  Object.fromEntries(
    Object.entries(row as Record<string, unknown>).filter(([key]) => !columns.includes(key)),
  );

/** Marie's list, drafted: the tool's answer, its confirmation, and the draft as it was stored. */
async function drafted() {
  const { db, deps } = myClash();
  const answer = await draftPeople({ event: 'fal-2026', people: PEOPLE }, caller, deps);
  const row = writesTo(db, DRAFTS)[0]!.row as SupabaseRow;
  const stored = { id: DRAFT_ID, updated_at: SHOWN, applied_at: null, ...row };
  const waiting = { ...stored, events: { organization_id: ORG } };
  return { db, answer, row, waiting, token: (answer as { confirmation: string }).confirmation };
}

beforeEach(() => {
  resetWorld();
  logged.length = 0;
  for (const level of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
  }
});
afterEach(() => {
  expectNoAddress(logged);
  vi.restoreAllMocks();
});

describe("Léa's address", () => {
  it('waits in people_emails only: no other column, answer or audit row holds one', async () => {
    const { db, answer, row } = await drafted();

    expect(row).toMatchObject({ draft_type: 'people_add', status: 'ready' });
    expect(row['people_emails']).toEqual([ADDRESS, null]);
    expectNoAddress([apartFrom(row, 'people_emails'), answer, writesTo(db, 'audit_log')]);
    expect(answer).toMatchObject({
      draft: [
        {
          people: [
            { name: 'Léa Martin', hasEmail: true },
            { name: 'Tom Roux', club: 'Salle Test', hasEmail: false },
          ],
          skipped: [{ name: 'Anna Blanc', reason: 'already_on_roster' }],
          newClubs: [{ name: 'Salle Test' }],
          knownClubs: [],
        },
      ],
    });
    expectNoRawIds(answer);
  });

  it('goes on the roster with a yes, and the draft lets it go in the same write', async () => {
    const { waiting, token } = await drafted();
    const { db, deps }: World = myClash([waiting]);
    const answer = await applyDraft(token, caller, deps);

    const inserts = writesTo(db, 'persons').filter((write) => write.op === 'insert');
    expect(inserts.map((write) => write.row)).toMatchObject([
      { given_name: 'Léa', email: ADDRESS, created_by_user_id: caller.userId },
      { given_name: 'Tom', email: null, club_id: id(110) },
    ]);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([
      { status: 'applied', people_emails: null },
    ]);
    expect(answer).toMatchObject({
      result: 'Done',
      report: {
        done: ['Léa Martin', 'Tom Roux'],
        skipped: [],
        notSaved: [],
        newClubs: ['Salle Test'],
      },
    });
    expectNoRawIds(answer);
    expectNoAddress([answer, db.writes.filter((write) => write.table !== 'persons')]);
  });

  it('is wiped by a no, and goes nowhere', async () => {
    const { waiting, token } = await drafted();
    const { db, deps }: World = myClash([waiting]);
    expect(await rejectDraft(token, caller, deps)).toEqual({ result: 'Rejected' });

    expect(writesTo(db, 'persons')).toEqual([]);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([
      { status: 'rejected', people_emails: null },
    ]);
    expectNoAddress(db.writes);
  });
});
