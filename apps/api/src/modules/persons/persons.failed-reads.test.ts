/**
 * The reads an organiser's add asks before it saves: is this address, this name or this profile on the
 * roster already. A read that failed is no "no": read as one, the add saved a person a second time.
 * Nothing is saved before they all answer, a new Club either.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall, LOST, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { CsvImportService } from './csv-import.service';
import { PersonsService } from './persons.service';

vi.mock('../auth/claimed-person-sync', () => ({
  freeRowOfAnotherAddress: vi.fn(),
  syncRowsOfClaimedProfile: vi.fn(),
}));

const EVENT = 'ev-open';
const onRoster = (id: string, over: object = {}) => ({
  id,
  event_id: EVENT,
  given_name: 'Anna',
  family_name: 'Petit',
  email: null,
  global_person_id: null,
  ...over,
});
const profile = (id: string) => ({
  id,
  club_id: null,
  deleted_at: null,
  merged_into_id: null,
  account_deleted_at: null,
});

function adding(dto: object, roster: object[] = [], resolved: object = {}) {
  const db = mockSupabase({
    persons: { rows: roster as never, returning: { id: 'p-new', clubs: null } },
    global_persons: { rows: [profile('gp-marc'), profile('gp-anna')] },
    clubs: { rows: [], returning: { id: 'club-new' } },
  });
  const resolver = {
    resolveOrCreateGlobalPerson: vi
      .fn()
      .mockResolvedValue({ id: 'gp-new', mintReason: null, ...resolved }),
  };
  const csv = new CsvImportService();
  const service = new PersonsService(db as never, csv, {} as never, resolver as never);
  const press = () =>
    service.createPerson(
      EVENT,
      { givenName: 'Marc', familyName: 'Roux', ...dto } as never,
      'u-claire',
    );
  return { db, press };
}

afterEach(() => vi.restoreAllMocks());

describe('a read that failed saves nobody', () => {
  it.each([
    ['the address', { email: 'marc@example.com' }, 'id, email'],
    ['the name', {}, 'id, email, given_name, family_name'],
    ['the profile', { email: 'marc@example.com', globalPersonId: 'gp-marc' }, 'id'],
  ])('%s', async (_, dto, columns) => {
    quietFailedCalls();
    const { db, press } = adding(dto);
    const asked = failCall(db.from, { table: 'persons', verb: 'select', columns });
    await expect(press()).rejects.toThrow(lostOf('the read of persons'));
    expect(asked()).toBe(true);
    expect(db.writes).toEqual([]);
  });
});

describe('an add that saves nobody makes no Club, and looks for none', () => {
  const NEW_CLUB = { newClubName: 'Lyon AMHE' };
  const MARC = { given_name: 'Marc', family_name: 'Roux' };
  it.each([
    ['the address', { email: 'marc@example.com' }, { email: 'marc@example.com' }, 'id, email'],
    ['the name', {}, MARC, 'id, email, given_name, family_name'],
    ['the profile', { globalPersonId: 'gp-marc' }, { global_person_id: 'gp-marc' }, 'id'],
  ])('%s is on the roster, or its read failed', async (_, dto, row, columns) => {
    quietFailedCalls();
    const taken = adding({ ...NEW_CLUB, ...dto }, [onRoster('p-1', row)]);
    await expect(taken.press()).rejects.toMatchObject({ status: 409 });

    const down = adding({ ...NEW_CLUB, ...dto });
    const asked = failCall(down.db.from, { table: 'persons', verb: 'select', columns });
    await expect(down.press()).rejects.toThrow(lostOf('the read of persons'));
    expect(asked()).toBe(true);

    for (const { db } of [taken, down]) {
      expect(db.rpc).not.toHaveBeenCalled();
      expect(db.writes).toEqual([]);
    }
  });
});

describe('a read of a Club that failed is no "no Club"', () => {
  it("the profile's Club, read when the add names none: nobody is saved Club-less", async () => {
    // Read as "no Club", Marc was saved with none, and his profile's Club never reached the row.
    quietFailedCalls();
    const { db, press } = adding({});
    const asked = failCall(db.from, {
      table: 'global_persons',
      verb: 'select',
      columns: 'club_id',
    });
    await expect(press()).rejects.toThrow(lostOf('the read of global_persons'));
    expect(asked()).toBe(true);
    expect(db.writes).toEqual([]);
  });

  it("a profile the resolver just made is not read: its Club is the add's, none", async () => {
    // Read and failed, the add left a new profile that no row holds.
    const { db, press } = adding({}, [], { created: true });
    await press();
    expect(selectsFor(db.from, 'global_persons')).not.toContain('club_id');
    expect(writesTo(db, 'persons')[0]?.row).toMatchObject({ club_id: null });
  });

  it('the look for a Club by its name: no second Club, nobody saved', async () => {
    // Read as "no such Club", the add made a second "Lyon AMHE".
    quietFailedCalls();
    const { db, press } = adding({ newClubName: 'Lyon AMHE' });
    const limit = vi.fn().mockResolvedValue(LOST);
    db.rpc.mockImplementation((() => ({ limit })) as never);
    await expect(press()).rejects.toThrow(lostOf('the call of find_club_by_name'));
    expect(db.rpc).toHaveBeenCalledWith('find_club_by_name', {
      search_name: 'Lyon AMHE',
      threshold: 0.4,
    });
    // The look read whole, its five best: the Club of the same name is among them (ruling 1329).
    expect(limit.mock.calls).toEqual([[5]]);
    expect(db.writes).toEqual([]);
  });

  it('the insert of the new Club: nobody is saved Club-less', async () => {
    // Read as "no Club", Marc was saved with none (review R7/T18, M2).
    quietFailedCalls();
    const { db, press } = adding({ newClubName: 'Lyon AMHE' });
    db.rpc.mockImplementation((() => ({
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    })) as never);
    const asked = failCall(db.from, { table: 'clubs', verb: 'insert' });
    await expect(press()).rejects.toThrow(lostOf('the insert of clubs'));
    expect(asked()).toBe(true);
    expect(writesTo(db, 'persons')).toEqual([]);
  });
});

describe('what each read asks', () => {
  it('the address: this Event only, the same address only', async () => {
    // `_` is any character to the database: another address must not refuse this one.
    const other = onRoster('p-1', { email: 'marcxroux@example.com' });
    const elsewhere = onRoster('p-2', { email: 'marc_roux@example.com', event_id: 'ev-other' });
    const { db, press } = adding({ email: 'Marc_Roux@example.com' }, [other, elsewhere]);
    await press();
    expect(selectsFor(db.from, 'persons')[0]).toBe('id, email');
    expect(filtersFor(db.from, 'persons', 'ilike')).toEqual([['email', 'marc_roux@example.com']]);
  });

  it('the address: on the roster, whatever its case, behind a look-alike', async () => {
    const roster = [
      onRoster('p-1', { email: 'marcxroux@example.com' }),
      onRoster('p-2', { email: 'Marc_Roux@Example.com' }),
    ];
    const { db, press } = adding({ email: 'marc_roux@example.com' }, roster);
    await expect(press()).rejects.toMatchObject({ status: 409 });
    expect(db.writes).toEqual([]);
  });

  it('the profile: this Event and this profile', async () => {
    const roster = [
      onRoster('p-1', { global_person_id: 'gp-marc', event_id: 'ev-other' }),
      onRoster('p-2', { global_person_id: 'gp-anna' }),
    ];
    await expect(adding({ globalPersonId: 'gp-marc' }, roster).press()).resolves.toBeDefined();
    await expect(adding({ globalPersonId: 'gp-anna' }, roster).press()).rejects.toMatchObject({
      status: 409,
    });
  });

  it('the profile: on two rows of the roster already is on it', async () => {
    const roster = ['p-1', 'p-2'].map((id) => onRoster(id, { global_person_id: 'gp-marc' }));
    const run = adding({ globalPersonId: 'gp-marc' }, roster).press();
    await expect(run).rejects.toMatchObject({ status: 409 });
  });
});
