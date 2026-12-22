/**
 * Both erasures close the open people drafts that hold the person's address (slice S6, rulings 1053,
 * 1061.10), and take the entry at its place out (ruling 1067). The story: Marie gave Claude a list with
 * Léa's address, and has not answered. Léa is not at the Event yet, so nothing but the address finds the
 * draft. Léa erases their account. The receipt says how many drafts, and holds no address. That draft then
 * leads to its Event: what else names Léa there loses the name too.
 */
import { describe, expect, it } from 'vitest';
import { failCall, LOST } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type { RecordedWrite, SupabaseRow } from '../../common/testing/supabase-chain';
import {
  PERSONAL,
  VERIFIED,
  liveErasure,
  type AccountAnswer,
  type Call,
} from './erasure-live.fixtures';
import { pseudonymFor } from './erasure-redaction';

const LEA = 'u-lea';
const GP_LEA = 'gp-lea';
const DRAFTS = 'organizer_ai_assistant_drafts';

const onRoster = (
  id: string,
  profile: string,
  email: string | null,
  claimedBy: string | null = null,
): SupabaseRow => ({
  ...PERSONAL,
  id,
  global_person_id: profile,
  claimed_by_user_id: claimedBy,
  email,
});

const HERS = { givenName: 'Léa', familyName: 'Roux-Test', club: 'Salle Test', hemaRatingsId: '77' };
const TOM = { givenName: 'Tom', familyName: 'Berger', club: 'Lille', hasEmail: true };
const GONE = { givenName: pseudonymFor(GP_LEA), familyName: '' };

/** A list that waits, at an Event Léa has nothing to do with: Tom, then one entry for each address. */
const waiting = (id: string, ...addresses: string[]): SupabaseRow => ({
  id,
  event_id: 'e-elsewhere',
  draft_type: 'people_add',
  status: 'ready',
  applied_at: null,
  updated_at: '2026-12-01T10:00:00+00:00',
  people_emails: ['tom@example.test', ...addresses],
  proposed_actions_json: [
    { kind: 'add_people', people: [TOM, ...addresses.map(() => HERS)], skipped: [] },
  ],
});
/** A draft of an Event that no address of Léa's leads to: a namesake's, for all MyClash knows. */
const atAnother = (draft: SupabaseRow): SupabaseRow => ({ ...draft, event_id: 'e-9' });
/** An answered or superseded draft: it holds no address, and only its Event leads to it. */
const answered = (id: string, actions: unknown): SupabaseRow => ({
  ...waiting(id),
  status: 'rejected',
  people_emails: null,
  proposed_actions_json: actions,
});

type Extra = {
  account?: AccountAnswer;
  claimed?: SupabaseRow[];
  after?: (call: Call, drafts: SupabaseRow[]) => void;
};

/** Léa's profile, a duplicate merged into it, and a row linked to each; `claimed`: more rows. */
function world(drafts: SupabaseRow[], { account, claimed = [], after }: Extra = {}) {
  const erasure = liveErasure(
    {
      global_persons: [
        {
          id: GP_LEA,
          claimed_by_user_id: LEA,
          merged_into_id: null,
          email: 'lea@example.test',
          given_name: 'Léa',
          family_name: 'Roux-Test',
        },
        {
          id: 'gp-duplicate',
          claimed_by_user_id: null,
          merged_into_id: GP_LEA,
          email: 'lea.old@example.test',
        },
      ],
      persons: [
        onRoster('p-1', GP_LEA, 'l.roux@example.test'),
        onRoster('p-2', 'gp-duplicate', 'lea@example.test'),
        ...claimed,
      ],
      drafts,
    },
    (call) => after?.(call, drafts),
    account,
  );
  return { ...erasure, find: (id: string) => drafts.find((draft) => draft['id'] === id)! };
}
type World = ReturnType<typeof world>;

/** Closed by MyClash, with no address, and `hers` entries of Léa's replaced; Tom's stays. */
const closed = (hers = 1) => ({
  status: 'rejected',
  rejected_by_user_id: null,
  people_emails: null,
  error: 'people_draft_closed',
  proposed_actions_json: [
    { kind: 'add_people', people: [TOM, ...Array.from({ length: hers }, () => GONE)], skipped: [] },
  ],
});

const DOORS = [
  ['an account deletion', (w: World) => w.service.redactSubject(LEA)],
  ['an anonymisation', async (w: World) => (await w.service.anonymiseGlobalPerson(GP_LEA)).counts],
] as const;

describe.each(DOORS)('%s', (_, erase) => {
  it('closes the drafts of the addresses it clears, a merged profile’s too, and takes the entry out', async () => {
    const other = atAnother(waiting('nobody of hers', 'ana@example.test'));
    const w = world([
      waiting('hers', 'lea@example.test'),
      waiting('old', 'lea.old@example.test'),
      { ...other },
    ]);
    const counts = await erase(w);

    expect(w.db.writes[0]).toMatchObject({ table: DRAFTS, row: { people_emails: null } });
    expect(w.find('hers')).toMatchObject(closed());
    expect(w.find('old')).toMatchObject(closed());
    expect(w.find('nobody of hers')).toEqual(other);
    expect(counts).toMatchObject({ [DRAFTS]: 2, [`${DRAFTS}.names`]: 2 });
    expect(JSON.stringify(counts)).not.toContain('@');
    expect(Object.values(counts).every((count) => typeof count === 'number')).toBe(true);
  });

  // The first write wipes the addresses: nothing would find the second entry after it.
  it('takes both entries out of a list that has them twice, by two addresses', async () => {
    const w = world([waiting('twice', 'lea@example.test', 'lea.old@example.test')]);
    expect(await erase(w)).toMatchObject({ [DRAFTS]: 1 });
    expect(w.find('twice')).toMatchObject(closed(2));
  });

  // Marie wrote them twice, the second time in full: that row was skipped, with no address of its own.
  it('takes them out of the skipped of the list too, by the name of their profile', async () => {
    const list = (person: unknown, name: string) => [
      {
        kind: 'add_people',
        people: [TOM, person],
        skipped: [{ name, reason: 'repeated_in_list' }],
      },
    ];
    const typed = { givenName: 'L.', familyName: 'Roux' };
    const w = world([
      {
        ...waiting('d', 'lea@example.test'),
        proposed_actions_json: list(typed, 'Léa Roux-Test'),
      },
    ]);
    expect(await erase(w)).toMatchObject({ [DRAFTS]: 1, [`${DRAFTS}.names`]: 1 });
    expect(w.find('d')['proposed_actions_json']).toEqual(list(GONE, GONE.givenName));
  });

  // Marie gave the list again: the first draft was superseded, its addresses wiped and its names kept.
  it('takes them out of the draft the waiting one superseded, and of no other Event', async () => {
    const list = [{ kind: 'add_people', people: [TOM, HERS], skipped: [] }];
    const w = world([
      answered('first', list),
      waiting('second', 'lea@example.test'),
      atAnother(answered('other', list)),
    ]);
    expect(await erase(w)).toMatchObject({ [DRAFTS]: 1, [`${DRAFTS}.names`]: 2 });
    expect(w.find('first')['proposed_actions_json']).toEqual(closed().proposed_actions_json);
    expect(w.find('second')).toMatchObject(closed());
    expect(w.find('other')['proposed_actions_json']).toEqual(list);
  });

  // A parent gave Léa's address for Tim: their profile says who they are, so Tim stays in the other list.
  it('does not look elsewhere for the name at their address when their profile gives another', async () => {
    const tim = { givenName: 'Tim', familyName: 'Roux-Test' };
    const first = answered('first', [{ kind: 'add_people', people: [TOM, tim], skipped: [] }]);
    const second = {
      ...waiting('second', 'lea@example.test'),
      proposed_actions_json: first['proposed_actions_json'],
    };
    const w = world([{ ...first }, second]);
    await erase(w);
    expect(w.find('second')).toMatchObject(closed());
    expect(w.find('first')).toEqual(first);
  });

  it('closes a draft saved while it ran', async () => {
    const w = world([], {
      after: ({ table, op, nth }, drafts) => {
        if (table === 'global_persons' && op === 'update' && nth === 1)
          drafts.push(waiting('late', 'lea@example.test'));
      },
    });
    await erase(w);
    expect(w.find('late')).toMatchObject(closed());
  });

  // Marie says yes while Léa is erased: the Apply wins, and its claim wipes the addresses. The read led to
  // the Event before the write was lost.
  it('a draft applied between its read and its write stays applied, and loses the name', async () => {
    const applied = {
      status: 'applied',
      applied_at: '2026-12-01T10:00:09+00:00',
      updated_at: '2026-12-01T10:00:09+00:00',
      people_emails: null,
    };
    const w: World = world([waiting('d', 'lea@example.test')], {
      after: ({ table, op, nth }) => {
        if (table === DRAFTS && op === 'read' && nth === 1) Object.assign(w.find('d'), applied);
      },
    });
    expect(await erase(w)).toMatchObject({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 1 });
    expect(w.find('d')).toEqual({
      ...waiting('d', 'lea@example.test'),
      ...applied,
      updated_at: '2026-12-01T10:00:09.001Z',
      proposed_actions_json: closed().proposed_actions_json,
    });
  });

  it('a close that fails stops it with nothing written, so a retry finds the addresses', async () => {
    quietFailedCalls();
    const w = world([waiting('hers', 'lea@example.test')]);
    const ask = w.db.from.getMockImplementation()!;
    failCall(w.db.from, { table: DRAFTS, verb: 'update' });
    await expect(erase(w)).rejects.toThrow(`the write of ${DRAFTS}`);
    expect(w.db.writes).toEqual([]);

    w.db.from.mockImplementation(ask);
    await erase(w);
    expect(w.find('hers')).toMatchObject(closed());
  });
});

/** Ana has an account, and neither a profile nor a roster row: only a list says their name. */
describe('a deletion of an account that gives no name', () => {
  const ana = { givenName: 'Ana', familyName: 'Costa-Test', club: 'Porto' };
  const marker = pseudonymFor('u-ana');
  const gone = { givenName: marker, familyName: '' };
  const list = (person: unknown, ...names: string[]) => [
    {
      kind: 'add_people',
      people: [TOM, person],
      skipped: names.map((name) => ({ name, reason: 'repeated_in_list' })),
    },
  ];
  const second = () => ({
    ...waiting('second', 'ana@example.test'),
    proposed_actions_json: list(ana, 'COSTA-TEST Ana', 'Tom Berger'),
  });
  const account = { ...VERIFIED, data: { ...VERIFIED.data, email: 'ana@example.test' } };

  // Marie gave the list again: the first draft was superseded, and its addresses wiped.
  it('looks for the name at their address in every draft of that Event, and of no other', async () => {
    // Another Event their address leads to, where a list spells the name another way.
    const elsewhere = atAnother(answered('elsewhere', list(ana, 'Ana Costa-Test')));
    const typed = { ...second(), id: 'typed', proposed_actions_json: list({ givenName: 'A. C.' }) };
    // An organiser added them, then deleted their Person: no row has that id.
    const entered = (person: unknown) => [{ kind: 'register', entrants: [person], skipped: [] }];
    const personId = '3b1f6c1e-0a55-4c2e-9a10-000000000005';
    const drafts = [
      answered('first', list(ana, 'Ana Costa-Test')),
      answered('entered', entered({ personId, name: 'Ana Costa-Test' })),
      second(),
      { ...elsewhere },
      atAnother(typed),
    ];
    const w = world(drafts, { account });
    expect(await w.service.redactSubject('u-ana')).toMatchObject({
      [DRAFTS]: 2,
      [`${DRAFTS}.names`]: 4,
    });
    expect(w.find('entered')['proposed_actions_json']).toEqual(entered({ personId, name: marker }));
    expect(w.find('second')['proposed_actions_json']).toEqual(list(gone, marker, 'Tom Berger'));
    expect(w.find('first')['proposed_actions_json']).toEqual(list(gone, marker));
    expect(w.find('elsewhere')).toEqual(elsewhere);
  });

  it('a failure after the close finds the name gone already', async () => {
    const w = world([answered('first', list(ana)), second()], { account });
    w.db.rpc.mockResolvedValueOnce(LOST);
    await expect(w.service.redactSubject('u-ana')).rejects.toThrow();
    expect(w.find('first')['proposed_actions_json']).toEqual(list(gone));
  });

  // The Apply's claim wipes the addresses: the name was read before the write was lost.
  it('takes it out of a draft applied between its read and its write', async () => {
    const applied = { status: 'applied', people_emails: null, updated_at: '2026-12-01T10:00:09Z' };
    const w: World = world([second()], {
      account,
      after: ({ table, op, nth }) => {
        if (table === DRAFTS && op === 'read' && nth === 1)
          Object.assign(w.find('second'), applied);
      },
    });
    await w.service.redactSubject('u-ana');
    expect(w.find('second')).toMatchObject({
      status: 'applied',
      proposed_actions_json: list(gone, marker, 'Tom Berger'),
    });
  });
});

describe('an account deletion alone', () => {
  // The close wipes the address, the one thing that leads to this Event: a retry would not find it.
  it('that fails after the close has taken the name out of the superseded draft; the retry ends it', async () => {
    const list = [{ kind: 'add_people', people: [TOM, HERS], skipped: [] }];
    const w = world([answered('first', list), waiting('second', 'lea@example.test')]);
    w.db.rpc.mockResolvedValueOnce(LOST);
    await expect(w.service.redactSubject(LEA)).rejects.toThrow();
    expect(w.find('second')).toMatchObject(closed());
    expect(w.find('first')['proposed_actions_json']).toEqual(closed().proposed_actions_json);
    expect(await w.service.redactSubject(LEA)).toMatchObject({
      [DRAFTS]: 0,
      [`${DRAFTS}.names`]: 0,
    });
  });

  it('closes those of the rows it claims too, read before they are cleared', async () => {
    const claimed = [onRoster('p-3', 'gp-else', 'l.roux@example.test', LEA)];
    const w = world([waiting('hers', 'l.roux@example.test')], { claimed });
    await w.service.redactSubject(LEA);
    expect(w.find('hers')).toMatchObject(closed());
  });

  // A failure at the second time leaves the claims, so the account can be erased again.
  it('asks the second time once the rows are cleared, before the claims go', async () => {
    const w = world([], {
      after: ({ table, op, nth }, drafts) => {
        if (table === 'global_persons' && op === 'update' && nth === 1)
          drafts.push(waiting('late', 'lea@example.test'));
      },
    });
    await w.service.redactSubject(LEA);

    const { writes } = w.db;
    const clears = (column: string) => (write: RecordedWrite) =>
      write.table === 'persons' && (write.row as SupabaseRow)[column] === null;
    const again = writes.findIndex((write) => write.table === DRAFTS);
    const cleared = writes.findIndex(clears('email'));
    expect(cleared).toBeGreaterThan(0);
    expect(again).toBeGreaterThan(cleared);
    const claimsGone = writes.map(clears('claimed_by_user_id')).lastIndexOf(true);
    expect(claimsGone).toBeGreaterThan(again);
  });

  it('an address the account never confirmed closes none: only those its deletion clears do', async () => {
    const unproven = { email: 'typed@example.test', email_confirmed_at: null };
    const typed = atAnother(waiting('typed', 'typed@example.test'));
    const w = world([{ ...typed }, waiting('hers', 'lea@example.test')], {
      account: { ...VERIFIED, data: unproven },
    });
    await w.service.redactSubject(LEA);
    expect(w.find('typed')).toEqual(typed);
    expect(w.find('hers')).toMatchObject(closed());
  });
});
