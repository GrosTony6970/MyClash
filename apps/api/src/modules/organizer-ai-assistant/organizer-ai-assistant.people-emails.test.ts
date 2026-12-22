import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { selectsFor, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { resetHarness, service, TOURNAMENT_1 } from './organizer-ai-assistant.harness';
import { DRAFTS, draftRow, EVENT, seededWith } from './organizer-ai-assistant.row-drafts.fixtures';

/**
 * The addresses of a people draft in the draft engine (slice S6; rulings 1053, 1061.1 to 1061.3).
 * Marie gives Claude two fighters, Léa with an address. The address waits for her yes in a column
 * of its own: no stored action, no answer, no audit row and no check's words hold it, and the write
 * that closes the draft wipes it.
 */

const kind = vi.hoisted(() => ({ faults: [] as string[], apply: vi.fn() }));
/** The kind `add_people`, doubled: this suite is about the frame around it. */
vi.mock('./row-actions', () => ({
  isRowActionKind: (name: unknown) => name === 'add_people',
  rowActionFaults: () => kind.faults,
  assertRowDraftFits: async () => undefined,
  applyRowAction: kind.apply,
}));

const NOW = '2026-12-20T10:00:00.000Z';
const ADDRESS = 'lea@example.com';
const LEA = { givenName: 'Léa', familyName: 'Martin', hasEmail: true };
const TOM = { givenName: 'Tom', familyName: 'Roux' };
const add = (...people: object[]) => ({ kind: 'add_people', people, skipped: [], newClubs: [] });
const GIVEN = add({ ...LEA, email: ADDRESS }, TOM);
const STORED = add(LEA, TOM);
const REPORT = { done: ['Léa Martin', 'Tom Roux'], skipped: [], notSaved: [] };

const save = (action: Record<string, unknown>) =>
  service().createDraftFromAction(EVENT, 'user-1', [action], { source: 'mcp' });

/** The waiting draft, as a read finds it. */
const waiting = (): SupabaseRow => ({
  ...draftRow('people_add', [STORED]),
  people_emails: [ADDRESS, null],
});

/** No address at any depth: not the one given, nor any other. */
const expectNoAddress = (value: unknown) => expect(JSON.stringify(value)).not.toContain('@');

beforeEach(() => {
  resetHarness();
  kind.faults = [];
  kind.apply.mockResolvedValue(REPORT);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => vi.useRealTimers());

describe('the save of a people draft', () => {
  it('stores the addresses apart, and answers, words and audits none', async () => {
    const db = seededWith({}, []);
    const draft = await save(GIVEN);

    expect(draft).toMatchObject({ status: 'ready', proposedActions: [STORED] });
    const { people_emails, ...row } = writesTo(db, DRAFTS)[0]?.row as Record<string, unknown>;
    expect(people_emails).toEqual([ADDRESS, null]);
    expect(row).toEqual({
      event_id: EVENT,
      tournament_id: null,
      actor_user_id: 'user-1',
      draft_type: 'people_add',
      prompt: 'Claude proposed: add_people',
      summary: null,
      proposed_actions_json: [STORED],
      validation_state: { ok: true, warnings: [], errors: [] },
      status: 'ready',
      error: null,
      source: 'mcp',
      conversation_id: null,
    });
    expectNoAddress([draft, row, writesTo(db, 'audit_log')]);
  });

  it('stores no list when nobody has an address: an empty column, not a list of nulls', async () => {
    const db = seededWith({}, []);
    await save(add(TOM));
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({ status: 'ready', people_emails: null });
  });

  it('keeps no address of a draft its check refused: it can never be applied', async () => {
    kind.faults = ['Person 1 is refused'];
    const db = seededWith({}, []);
    const draft = await save(GIVEN);

    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({ status: 'failed', people_emails: null });
    expectNoAddress([draft, db.writes]);
  });

  it('wipes the addresses of the older list it supersedes', async () => {
    const db = seededWith({}, []);
    await save(add(TOM));
    expect(writesTo(db, DRAFTS)[1]).toMatchObject({
      op: 'update',
      row: {
        status: 'rejected',
        rejected_at: NOW,
        rejected_by_user_id: 'user-1',
        people_emails: null,
        updated_at: NOW,
      },
    });
  });
});

describe('a yes to a people draft', () => {
  it('hands the kind each person with their address, and wipes the copy at the claim', async () => {
    const db = seededWith({}, [waiting()]);
    const answer = await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(kind.apply.mock.calls.map((args) => args.slice(2))).toEqual([[EVENT, 'user-1', GIVEN]]);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toEqual([
      {
        status: 'applied',
        applied_at: NOW,
        applied_by_user_id: 'user-1',
        people_emails: null,
        updated_at: NOW,
      },
    ]);
    // `*`: the addresses are on the row the claim wipes them from.
    expect(selectsFor(db.from, DRAFTS)[0]).toBe('*, events(organization_id)');
    expect(answer).toEqual({
      id: 'draft-1',
      status: 'applied',
      appliedResults: [{ kind: 'add_people', result: REPORT }],
      report: REPORT,
    });
    expectNoAddress([answer, db.writes]);
  });

  it('that fails part-way stores and audits no address', async () => {
    kind.apply.mockRejectedValue(new Error(`could not save ${ADDRESS}`));
    const db = seededWith({}, [waiting()]);
    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toThrow();

    expect(writesTo(db, DRAFTS)).toHaveLength(2);
    expectNoAddress(db.writes);
  });
});

describe('a no to a people draft, and an edit of it', () => {
  it('wipes the addresses with the reject', async () => {
    const db = seededWith({}, [waiting()]);
    const draft = await service().updateDraft(EVENT, 'draft-1', 'user-1', { status: 'rejected' });

    expect(writesTo(db, DRAFTS).map((write) => write.row)).toEqual([
      {
        updated_at: NOW,
        status: 'rejected',
        rejected_at: NOW,
        rejected_by_user_id: 'user-1',
        people_emails: null,
      },
    ]);
    expectNoAddress([draft, db.writes]);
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
  ])('refuses new actions in a %s draft: nothing is written', async (type) => {
    const db = seededWith({}, [{ ...waiting(), draft_type: type }]);
    await expect(
      service().updateDraft(EVENT, 'draft-1', 'user-1', { proposedActions: [add(TOM)] }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'The people of this draft cannot be edited: ask for a new draft.',
    });
    expect(db.writes).toEqual([]);
  });

  it('refuses people put in a draft of another type: no row holds their address', async () => {
    const db = seededWith({}, [draftRow('tournament_config', [{ kind: 'create_tournament' }])]);
    await expect(
      service().updateDraft(EVENT, 'draft-1', 'user-1', {
        proposedActions: [{ kind: 'create_tournament' }, GIVEN],
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'The people of this draft cannot be edited: ask for a new draft.',
    });
    expectNoAddress(db.writes);
    expect(db.writes).toEqual([]);
  });

  it('answers the history and the open draft with no address', async () => {
    seededWith({}, [waiting()]);
    const assistant = service();
    expectNoAddress([
      await assistant.listDrafts(EVENT, 'user-1'),
      await assistant.getDraft(EVENT, 'draft-1', 'user-1'),
      [...(await assistant.draftsById(EVENT, ['draft-1'])).values()],
    ]);
  });
});

describe('a yes or a no to a people draft MyClash closed itself (rulings 1053, 1060)', () => {
  const closed = (error: string | null) => ({ ...waiting(), status: 'rejected', error });
  const assistant = () => service();

  it.each([
    ['a yes', () => assistant().applyDraft(EVENT, 'draft-1', 'user-1')],
    [
      'a no',
      () => assistant().updateDraft(EVENT, 'draft-1', 'user-1', { status: 'rejected' as const }),
    ],
  ])('%s hears that MyClash closed it, never why', async (_, press) => {
    const db = seededWith({}, [closed('people_draft_closed')]);
    await expect(press()).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'people_draft_closed',
        message: 'MyClash closed this draft. Ask for a new one.',
      },
    });
    expect(db.writes).toEqual([]);
  });

  it('a draft somebody rejected says so, as before', async () => {
    seededWith({}, [closed(null)]);
    await expect(assistant().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'draft_closed', message: 'This draft is already rejected.' },
    });
  });
});

/** The frame is doubled here with `add_people` alone: the registration kinds have a type and no entry. */
describe('a kind with a draft type and no check of its own', () => {
  it.each(['register', 'unregister'])('refuses %s as unsupported, saved failed', async (name) => {
    const db = seededWith({ tournaments: { rows: [{ id: TOURNAMENT_1, event_id: EVENT }] } }, []);
    const draft = await save({ kind: name, tournamentId: TOURNAMENT_1 });
    expect(draft).toMatchObject({
      status: 'failed',
      tournamentId: TOURNAMENT_1,
      validationState: { errors: [`Unsupported draft action: ${name}`] },
    });
    expect(writesTo(db, DRAFTS)).toHaveLength(1);
  });
});
