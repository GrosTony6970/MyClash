/**
 * The open people drafts that hold an address (slice S6, ruling 1053): closed by an erasure, with the
 * person's entry taken out (ruling 1067), and read for the person's own export. The ones nobody answered for a day: closed by the clean-up (ruling 1060).
 * The value of `contains` is JSON text: given as an array, supabase-js sends a Postgres array, which a
 * jsonb column refuses.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import {
  closeDraftsHolding,
  closeDraftsOfAccount,
  closeDraftsOfProfiles,
  closeUnansweredDrafts,
  draftEntriesOf,
} from './draft-addresses';

const DRAFTS = 'organizer_ai_assistant_drafts';

/** The drafts as a table for an erasure (`rows`), or as what any call answers. */
function world(
  drafts: SupabaseRow[] | { rows: SupabaseRow[] } = [],
  people: Record<string, SupabaseRow[]> = {},
) {
  const mock = mockSupabase({
    [DRAFTS]: Array.isArray(drafts) ? { data: drafts, error: null } : drafts,
    global_persons: { rows: people['global_persons'] ?? [] },
    persons: { rows: people['persons'] ?? [] },
  });
  return { ...mock, db: mock.service as never };
}

/** What the clean-up's write asks of a row: a people draft, still open. */
const OPEN = [
  { method: 'eq', args: ['draft_type', 'people_add'] },
  { method: 'in', args: ['status', ['draft', 'ready', 'failed']] },
  { method: 'is', args: ['applied_at', null] },
];
const MARKER = 'Removed profile 1a2b3c4d';
const erased = () => ({
  marker: MARKER,
  renamed: new Set<string>(),
  eventIds: new Set<string>(),
  entryNames: new Map<string, Set<string>>(),
});
const THEN = '2026-12-20T09:00:00.5+00:00';
const COLUMNS = 'id, event_id, updated_at, people_emails, proposed_actions_json';

/** A list Marie gave Claude: Paul, Nils with no address, and somebody at the third place. */
const list = (id: string, third: string, entry: SupabaseRow) => ({
  id,
  updated_at: THEN,
  people_emails: ['paul@example.com', null, third],
  proposed_actions_json: [
    {
      kind: 'add_people',
      people: [
        { givenName: 'Paul', familyName: 'Blanc', club: 'Lyon', hasEmail: true },
        { givenName: 'Nils', familyName: 'Berg' },
        entry,
      ],
      skipped: [{ name: 'Ana Costa', reason: 'already_on_event' }],
    },
  ],
});
const LEA = {
  givenName: 'Léa',
  familyName: 'Roux',
  club: 'Salle Test',
  hemaRatingsId: '1234',
  hasEmail: true,
};
const TOM = { givenName: 'Tom', familyName: 'Berger' };
const asked = (from: ReturnType<typeof world>['from']) =>
  filtersFor(from, DRAFTS, 'contains').map(([, address]) => address);

describe('the drafts an erasure closes', () => {
  it('are rejected by nobody, and lose the addresses and her entry in one write, the reason a code', async () => {
    const drafts = [list('d-1', 'lea@example.com', LEA), list('d-2', 'tom@example.com', LEA)];
    const { db, writes, from } = world({ rows: drafts });

    const counts = await closeDraftsHolding(db, [' Lea@Example.com '], erased());
    expect(counts).toEqual({ [DRAFTS]: 1, [`${DRAFTS}.names`]: 1 });

    const now = expect.stringMatching(/^\d{4}-\d\d-\d\dT/);
    const gone = { givenName: MARKER, familyName: '', hasEmail: true };
    expect(writes).toEqual([
      {
        table: DRAFTS,
        op: 'update',
        row: {
          status: 'rejected',
          rejected_at: now,
          rejected_by_user_id: null,
          people_emails: null,
          error: 'people_draft_closed',
          updated_at: now,
          proposed_actions_json: list('d-1', '', gone).proposed_actions_json,
        },
        filters: [
          { method: 'eq', args: ['id', 'd-1'] },
          { method: 'eq', args: ['updated_at', THEN] },
        ],
      },
    ]);
    expect(selectsFor(from, DRAFTS)).toEqual([COLUMNS, 'id']);
    expect(filtersFor(from, DRAFTS, 'contains')).toEqual([
      ['people_emails', '["lea@example.com"]'],
    ]);
  });

  it('lose the skipped of the same whole name as her entry too, however the list spells it', async () => {
    const skipped = (...names: string[]) => names.map((name) => ({ name, reason: 'repeated' }));
    const [action] = list('d-1', '', {
      ...LEA,
      givenName: 'Lea',
      familyName: 'Rou',
    }).proposed_actions_json;
    const draft = {
      ...list('d-1', 'lea@example.com', LEA),
      proposed_actions_json: [{ ...action, skipped: skipped('ROU Léa', 'Léa Roux', 'Paul Blanc') }],
    };
    const { db, writes } = world({ rows: [draft] });
    await closeDraftsHolding(db, ['lea@example.com'], erased());
    expect(writes[0]!.row).toMatchObject({
      proposed_actions_json: [{ skipped: skipped(MARKER, 'Léa Roux', 'Paul Blanc') }],
    });
  });

  // A row with an address is compared by its address only, so a list keeps both rows.
  it('lose an entry of her name with no address, before hers or after; one with another address stays', async () => {
    const twin = { ...LEA, club: 'Lille' };
    const people = [{ ...LEA, givenName: 'LEA', hasEmail: false }, LEA, LEA, twin, TOM];
    const draft = {
      ...list('d-1', '', LEA),
      people_emails: [null, 'lea@example.com', null, 'other.lea@example.com', null],
      proposed_actions_json: [{ kind: 'add_people', people, skipped: [] }],
    };
    const { db, writes } = world({ rows: [draft] });
    await closeDraftsHolding(db, ['lea@example.com'], erased());
    const gone = (hasEmail: boolean) => ({ givenName: MARKER, familyName: '', hasEmail });
    expect(writes[0]!.row).toMatchObject({
      proposed_actions_json: [{ people: [gone(false), gone(true), gone(true), twin, TOM] }],
    });
  });

  it('are asked once for each different address, and not at all for none', async () => {
    const { db, from } = world({ rows: [] });

    const none = { [DRAFTS]: 0, [`${DRAFTS}.names`]: 0 };
    expect(await closeDraftsHolding(db, ['', '  '], erased())).toEqual(none);
    expect(from).not.toHaveBeenCalled();

    const addresses = ['lea@example.com', 'LEA@example.com', 'l.roux@example.org'];
    expect(await closeDraftsHolding(db, addresses, erased())).toEqual(none);
    expect(asked(from)).toEqual(['["lea@example.com"]', '["l.roux@example.org"]']);
  });

  it.each([
    ['read', 'select'],
    ['write', 'update'],
  ] as const)('a %s that fails stops the erasure', async (what, verb) => {
    quietFailedCalls();
    const { db, from } = world({ rows: [list('d-1', 'lea@example.com', LEA)] });
    failCall(from, { table: DRAFTS, verb });
    await expect(closeDraftsHolding(db, ['lea@example.com'], erased())).rejects.toThrow(
      lostOf(`the ${what} of ${DRAFTS}`),
    );
  });

  it('of the profiles of one person: their addresses, and those of the roster rows linked to them', async () => {
    const { db, from } = world(
      { rows: [] },
      {
        global_persons: [
          { id: 'gp-lea', email: 'lea@example.com' },
          { id: 'gp-duplicate', email: 'lea.old@example.com' },
          { id: 'gp-other', email: 'other@example.com' },
        ],
        persons: [
          { id: 'p-1', global_person_id: 'gp-duplicate', email: 'l.roux@example.org' },
          { id: 'p-2', global_person_id: 'gp-lea', email: null },
          { id: 'p-3', global_person_id: 'gp-other', email: 'third@example.com' },
        ],
      },
    );

    const held = new Set(['first@example.com']);
    const ids = ['gp-lea', 'gp-duplicate'];
    await closeDraftsOfProfiles(db, ids, held, erased());
    // Kept for the erasure's second time, beside those of the pass before.
    const hers = ['lea@example.com', 'lea.old@example.com', 'l.roux@example.org'];
    expect([...held]).toEqual(['first@example.com', ...hers]);
    expect(asked(from)).toEqual([...held].map((address) => JSON.stringify([address])));
    expect(selectsFor(from, 'global_persons')).toEqual(['email']);
    expect(selectsFor(from, 'persons')).toEqual(['email']);
    expect(filtersFor(from, 'global_persons', 'in')).toEqual([['id', ids]]);
    expect(filtersFor(from, 'persons', 'in')).toEqual([['global_person_id', ids]]);
  });

  it('of an account: the address it proved, those of the rows it claims and of its profiles', async () => {
    const { db, from } = world(
      { rows: [] },
      {
        global_persons: [
          { id: 'gp-lea', email: 'lea.roux@example.com' },
          { id: 'gp-duplicate', email: 'lea.old@example.com' },
          { id: 'gp-other', email: 'other@example.com' },
        ],
        persons: [
          { id: 'p-1', claimed_by_user_id: 'u-lea', email: 'l.roux@example.org' },
          { id: 'p-2', claimed_by_user_id: 'u-lea', email: null },
          { id: 'p-3', claimed_by_user_id: 'u-tom', email: 'tom@example.com' },
          { id: 'p-4', claimed_by_user_id: null, email: 'free@example.com' },
        ],
      },
    );
    const held = new Set(['lea@example.com']);

    await closeDraftsOfAccount(db, 'u-lea', ['gp-lea', 'gp-duplicate'], held, erased());

    const all = ['lea@example.com', 'l.roux@example.org', 'lea.roux@example.com'];
    expect([...held]).toEqual([...all, 'lea.old@example.com']);
    expect(asked(from)).toEqual([...held].map((address) => JSON.stringify([address])));
    expect(selectsFor(from, 'persons')).toEqual(['email']);
    expect(filtersFor(from, 'persons', 'in')).toEqual([['claimed_by_user_id', ['u-lea']]]);
    // Its profiles in one read.
    expect(selectsFor(from, 'global_persons')).toEqual(['email']);
    expect(filtersFor(from, 'global_persons', 'in')).toEqual([['id', ['gp-lea', 'gp-duplicate']]]);
  });

  it.each(['global_persons', 'persons'])('a failed read of %s closes none', async (table) => {
    quietFailedCalls();
    const held = () => new Set(['lea@example.com']);
    for (const close of [
      (db: never) => closeDraftsOfProfiles(db, ['gp-lea'], held(), erased()),
      (db: never) => closeDraftsOfAccount(db, 'u-lea', ['gp-lea'], held(), erased()),
    ]) {
      const { db, from, writes } = world();
      failCall(from, { table, verb: 'select' });
      await expect(close(db)).rejects.toThrow(lostOf(`the read of ${table}`));
      expect(writes).toEqual([]);
      expect(asked(from)).toEqual([]);
    }
  });
});

describe('the drafts nobody answered (ruling 1060)', () => {
  afterEach(() => vi.useRealTimers());

  it('every open one created more than a day ago, with addresses or without', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T05:00:00.000Z'));
    const { db, writes, from } = world([{ id: 'd-1' }, { id: 'd-2' }, { id: 'd-3' }]);

    expect(await closeUnansweredDrafts(db)).toBe(3);

    expect(writes).toEqual([
      {
        table: DRAFTS,
        op: 'update',
        row: {
          status: 'rejected',
          rejected_at: '2026-12-20T05:00:00.000Z',
          rejected_by_user_id: null,
          people_emails: null,
          error: 'people_draft_closed',
          updated_at: '2026-12-20T05:00:00.000Z',
        },
        filters: [...OPEN, { method: 'lt', args: ['created_at', '2026-12-19T05:00:00.000Z'] }],
      },
    ]);
    expect(selectsFor(from, DRAFTS)).toEqual(['id']);
  });
});

describe('what an open draft holds about one person, for their own export', () => {
  const DRAFT = {
    created_at: '2026-12-20T09:00:00Z',
    events: { name: 'Lyon Open' },
    people_emails: ['paul@example.com', null, 'lea@example.com'],
    proposed_actions_json: [
      {
        kind: 'add_people',
        skipped: [{ name: 'Ana Costa', reason: 'already_on_event' }],
        people: [
          { givenName: 'Paul', familyName: 'Blanc', hasEmail: true },
          { givenName: 'Nils', familyName: 'Berg' },
          {
            givenName: 'Léa',
            familyName: 'Roux',
            club: 'Salle Test',
            hemaRatingsId: '1234',
            hasEmail: true,
            sameName: true,
          },
        ],
      },
    ],
  };

  it('is their own entry, the Event and the date, and nobody else of the list', async () => {
    const { db, from } = world([DRAFT]);

    expect(await draftEntriesOf(db, 'Lea@example.com')).toEqual([
      {
        event: 'Lyon Open',
        created_at: '2026-12-20T09:00:00Z',
        given_name: 'Léa',
        family_name: 'Roux',
        club: 'Salle Test',
        hema_ratings_id: '1234',
        email: 'lea@example.com',
      },
    ]);
    expect(selectsFor(from, DRAFTS)).toEqual([
      'proposed_actions_json, people_emails, created_at, events(name)',
    ]);
    const chain = from.mock.results[0]!.value as ReturnType<typeof from>;
    expect(chain.contains.mock.calls).toEqual([['people_emails', '["lea@example.com"]']]);
  });

  it('is nothing for an account with no proven address: nothing is read', async () => {
    const { db, from } = world([DRAFT]);
    expect(await draftEntriesOf(db, null)).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });

  it('a read that fails fails the export', async () => {
    quietFailedCalls();
    const { db, from } = world([DRAFT]);
    failCall(from, { table: DRAFTS, verb: 'select' });
    await expect(draftEntriesOf(db, 'lea@example.com')).rejects.toThrow(
      lostOf(`the read of ${DRAFTS}`),
    );
  });
});
