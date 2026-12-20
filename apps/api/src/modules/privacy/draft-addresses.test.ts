/**
 * The open people drafts that hold an address (slice S6, ruling 1053): closed by an erasure, read for
 * the person's own export. The ones nobody answered for a day: closed by the clean-up (ruling 1060).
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
  closeDraftsOfProfile,
  closeUnansweredDrafts,
  draftEntriesOf,
} from './draft-addresses';

const DRAFTS = 'organizer_ai_assistant_drafts';

function world(drafts: SupabaseRow[] = [], people: Record<string, SupabaseRow[]> = {}) {
  const mock = mockSupabase({
    [DRAFTS]: { data: drafts, error: null },
    global_persons: { rows: people['global_persons'] ?? [] },
    persons: { rows: people['persons'] ?? [] },
  });
  return { ...mock, db: mock.service as never };
}

/** What every closing write asks of a row: a people draft, still open. */
const OPEN = [
  { method: 'eq', args: ['draft_type', 'people_add'] },
  { method: 'in', args: ['status', ['draft', 'ready', 'failed']] },
  { method: 'is', args: ['applied_at', null] },
];
const openAndHolding = (address: string) => [
  ...OPEN,
  { method: 'contains', args: ['people_emails', JSON.stringify([address])] },
];

describe('the drafts an erasure closes', () => {
  it('are rejected by nobody and lose their addresses in one write, the reason a code', async () => {
    const { db, writes, from } = world([{ id: 'd-1' }, { id: 'd-2' }]);

    expect(await closeDraftsHolding(db, [' Lea@Example.com '])).toBe(2);

    const now = expect.stringMatching(/^\d{4}-\d\d-\d\dT/);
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
        },
        filters: openAndHolding('lea@example.com'),
      },
    ]);
    expect(selectsFor(from, DRAFTS)).toEqual(['id']);
  });

  it('one write for each different address, and none for no address', async () => {
    const { db, writes } = world([{ id: 'd-1' }]);

    expect(await closeDraftsHolding(db, [null, '', '  '])).toBe(0);
    expect(writes).toEqual([]);

    const asked = [null, 'lea@example.com', 'LEA@example.com', 'l.roux@example.org'];
    expect(await closeDraftsHolding(db, asked)).toBe(2);
    expect(writes.map((write) => write.filters)).toEqual([
      openAndHolding('lea@example.com'),
      openAndHolding('l.roux@example.org'),
    ]);
  });

  it('a write that fails stops the erasure', async () => {
    quietFailedCalls();
    const { db, from } = world();
    failCall(from, { table: DRAFTS, verb: 'update' });
    await expect(closeDraftsHolding(db, ['lea@example.com'])).rejects.toThrow(
      lostOf(`the write of ${DRAFTS}`),
    );
  });

  it('of a profile: its own address, and those of the roster rows linked to it', async () => {
    const { db, from, writes } = world([{ id: 'd-1' }], {
      global_persons: [
        { id: 'gp-lea', email: 'lea@example.com' },
        { id: 'gp-other', email: 'other@example.com' },
      ],
      persons: [
        { id: 'p-1', global_person_id: 'gp-lea', email: 'l.roux@example.org' },
        { id: 'p-2', global_person_id: 'gp-lea', email: null },
        { id: 'p-3', global_person_id: 'gp-other', email: 'third@example.com' },
      ],
    });

    const held = new Set(['old@example.com']);
    expect(await closeDraftsOfProfile(db, 'gp-lea', held)).toBe(2);
    // Kept for the erasure's second write, beside those of the profiles before it.
    expect([...held]).toEqual(['old@example.com', 'lea@example.com', 'l.roux@example.org']);

    expect(writes.map((write) => write.filters.at(-1)?.args[1])).toEqual([
      '["lea@example.com"]',
      '["l.roux@example.org"]',
    ]);
    expect(selectsFor(from, 'global_persons')).toEqual(['email']);
    expect(selectsFor(from, 'persons')).toEqual(['email']);
    expect(filtersFor(from, 'global_persons', 'in')).toEqual([['id', ['gp-lea']]]);
    expect(filtersFor(from, 'persons', 'in')).toEqual([['global_person_id', ['gp-lea']]]);
  });

  it('of an account: the address it proved, those of the rows it claims and of its profiles', async () => {
    const { db, from, writes } = world([{ id: 'd-1' }], {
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
    });
    const held = new Set(['lea@example.com']);

    expect(await closeDraftsOfAccount(db, 'u-lea', ['gp-lea', 'gp-duplicate'], held)).toBe(4);

    const all = ['lea@example.com', 'l.roux@example.org', 'lea.roux@example.com'];
    expect([...held]).toEqual([...all, 'lea.old@example.com']);
    expect(writes.map((write) => write.filters)).toEqual([...held].map(openAndHolding));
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
      (db: never) => closeDraftsOfProfile(db, 'gp-lea', held()),
      (db: never) => closeDraftsOfAccount(db, 'u-lea', ['gp-lea'], held()),
    ]) {
      const { db, from, writes } = world();
      failCall(from, { table, verb: 'select' });
      await expect(close(db)).rejects.toThrow(lostOf(`the read of ${table}`));
      expect(writes).toEqual([]);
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
