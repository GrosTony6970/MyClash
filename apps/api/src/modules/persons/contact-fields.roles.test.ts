/**
 * Who reads the contact fields of an Event's people: email, birth date, gender category, notes
 * (rulings 1259, 1267). An editor, an admin and an owner of the club read them, and platform staff
 * with any role there; every other member of the club reads names and Clubs, in every list of them.
 *
 * Driven through the real controllers, services and club-role check. The double hands back the
 * whole row whatever is selected, so what each role reads is held by its select.
 */
import { ForbiddenException } from '@nestjs/common';
import { ORG_ROLE_ORDER, type OrgRole } from '@myclash/types';
import { describe, expect, it, vi } from 'vitest';
import { mayReadContactFields } from '../../common/auth/contact-fields';
import { buildMigrationSchema } from '../../common/testing/migration-schema';
import { failCall } from '../../common/testing/failing-call';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { columnsFromSelect, embedsFromSelect } from '../../common/testing/supabase-select-parse';
import { OrganizationsService } from '../organizations/organizations.service';
import { PERSON_NULLED } from '../privacy/erasure-redaction';
import { RegistrationsController } from '../registrations/registrations.controller';
import { RegistrationsService } from '../registrations/registrations.service';
import { PersonsController } from './persons.controller';
import { PERSON_SELECT_WITHOUT_CONTACT } from './person-select';
import { PersonsService } from './persons.service';

const EVENT = '11111111-1111-4111-8111-111111111111';
const TOURNAMENT = '55555555-5555-4555-8555-555555555555';
const ANNA = '33333333-3333-4333-8333-333333333333';

const WITHOUT_CONTACT =
  'id, event_id, given_name, family_name, club_id, hema_ratings_id, claim_status, claimed_by_user_id, global_person_id, created_by_user_id, created_at, updated_at, clubs ( name )';

const REGISTRATIONS =
  '*, persons(id, given_name, family_name, email, club_id, global_persons(id, slug, display_name))';
const REGISTRATIONS_WITHOUT_CONTACT =
  '*, persons(id, given_name, family_name, club_id, global_persons(id, slug, display_name))';

const schema = buildMigrationSchema();

/** Owner of another club: a role read of the wrong club would show the fields. */
const ELSEWHERE = { organization_id: 'org-b', user_id: 'u-caller', role: 'owner' };

function world(role?: OrgRole, platformRole?: string) {
  const db = mockSupabase({
    platform_roles: {
      rows: platformRole ? [{ user_id: 'u-caller', role: platformRole }] : [],
    },
    events: { rows: [{ id: EVENT, organization_id: 'org-a' }] },
    tournaments: { rows: [{ id: TOURNAMENT, event_id: EVENT }] },
    persons: { rows: [{ id: ANNA, event_id: EVENT, given_name: 'Anna', clubs: { name: 'Lyon' } }] },
    registrations: { rows: [] },
    organization_members: {
      rows: [ELSEWHERE, ...(role ? [{ organization_id: 'org-a', user_id: 'u-caller', role }] : [])],
    },
  });
  const supabase = { service: db.service, getAuthUser: vi.fn(async (id: string) => ({ id })) };
  const orgs = new OrganizationsService(db as never);
  const none = {} as never;
  const persons = new PersonsController(
    new PersonsService(db as never, none, none, none),
    supabase as never,
    none,
    orgs,
    none,
  );
  const registrations = new RegistrationsController(
    new RegistrationsService(db as never, none, none, none),
    none,
    supabase as never,
    orgs,
  );
  const req = { headers: { authorization: 'Bearer u-caller' }, cookies: {} } as never;
  return { db, persons, registrations, req };
}

/** Who reads them, spelled out: a role moved in the order turns this red. */
const READERS: OrgRole[] = ['editor', 'admin', 'owner'];
const OTHERS: OrgRole[] = ['read_only', 'scorekeeper', 'referee', 'workshop_lead'];

describe('mayReadContactFields (rulings 1259, 1267)', () => {
  const asks = (role: OrgRole | undefined, platformRole?: string) =>
    mayReadContactFields(world(role, platformRole).db as never, role as OrgRole, 'u-caller');

  it('covers every role', () => {
    expect([...READERS, ...OTHERS].sort()).toEqual([...ORG_ROLE_ORDER].sort());
  });
  it.each(READERS)('%s reads them, with no read of the platform role', async (role) => {
    const { db } = world(role);
    expect(await mayReadContactFields(db as never, role, 'u-caller')).toBe(true);
    expect(db.from).not.toHaveBeenCalled();
  });
  it.each([...OTHERS, 'guest' as OrgRole])('%s does not', async (role) => {
    expect(await asks(role)).toBe(false);
  });
  it.each(['super_admin', 'platform_admin', 'platform_viewer'])(
    'a %s who is a read_only member does, as in the global person picker',
    async (platformRole) => expect(await asks('read_only', platformRole)).toBe(true),
  );
  it('a platform role that cannot be read gives nothing', async () => {
    const { db } = world('read_only', 'super_admin');
    failCall(db.from, { table: 'platform_roles', verb: 'select' });
    expect(await mayReadContactFields(db as never, 'read_only', 'u-caller')).toBe(false);
  });

  // The contact fields are those an erasure nulls on a roster row it reaches, the HEMA Ratings id
  // apart: the public list of participants reads it, until then and on a row no erasure reaches (a
  // linked, unclaimed one with another address or none, 1269). A new column of `persons` turns this
  // red: it is read for every member or it is one of them. One more is left out, and says nothing of
  // the person: whether the organiser hid the text of the big screen (0369), which goes with that text.
  it('leaves out of a roster row the fields an erasure nulls but the HEMA Ratings id, and the mark of a hidden text', () => {
    const columns = [...(schema.columns.get('persons') ?? [])];
    expect(columns.length).toBeGreaterThan(10);
    const read = columnsFromSelect(PERSON_SELECT_WITHOUT_CONTACT, {});
    expect(read.filter((column) => !columns.includes(column))).toEqual([]);
    expect(columns.filter((column) => !read.includes(column)).sort()).toEqual(
      [
        ...PERSON_NULLED.filter((column) => column !== 'hema_ratings_id'),
        'presentation_text_hidden',
      ].sort(),
    );
  });

  // The reads pick their select by role, which the schema conformance scan skips.
  it("names only columns that exist in a Registration's Person", () => {
    const columns = schema.columns.get('persons');
    for (const select of [REGISTRATIONS, REGISTRATIONS_WITHOUT_CONTACT]) {
      const [person] = embedsFromSelect(select, {});
      expect(person?.target).toBe('persons');
      expect(person!.columns.filter((column) => !columns?.has(column))).toEqual([]);
      expect(person!.columns).not.toEqual([]);
    }
  });
});

describe("an Event's people, by club role", () => {
  it.each(OTHERS)('%s reads the list with names and Clubs, and no contact field', async (role) => {
    const { db, persons, req } = world(role);
    const [anna] = await persons.list(EVENT, req);

    // The page with Anna, then the empty one that ends the list.
    expect(selectsFor(db.from, 'persons')).toEqual([WITHOUT_CONTACT, WITHOUT_CONTACT]);
    expect(anna).toMatchObject({ id: ANNA, givenName: 'Anna', clubLabel: 'Lyon' });
    // The fields stay on the wire, empty: a screen reads a person with no address.
    expect(anna).toMatchObject({
      email: null,
      dateOfBirth: null,
      genderCategory: null,
      notes: null,
    });
  });

  it.each(OTHERS)('%s reads one person with no contact field', async (role) => {
    const { db, persons, req } = world(role);
    await persons.getOne(ANNA, req);
    expect(selectsFor(db.from, 'persons')).toEqual(['event_id', WITHOUT_CONTACT]);
  });

  it.each(OTHERS)("%s reads a Tournament's Registrations with no email", async (role) => {
    const { db, registrations, req } = world(role);
    await registrations.list(TOURNAMENT, req);
    expect(selectsFor(db.from, 'registrations')).toEqual([REGISTRATIONS_WITHOUT_CONTACT]);
  });

  it.each<[role: OrgRole, platformRole: string | undefined]>([
    ...READERS.map((role): [OrgRole, undefined] => [role, undefined]),
    ['read_only', 'super_admin'],
  ])('%s, platform role %s, reads all three whole', async (role, platformRole) => {
    const { db, persons, registrations, req } = world(role, platformRole);
    await persons.list(EVENT, req);
    await persons.getOne(ANNA, req);
    await registrations.list(TOURNAMENT, req);

    // The list's two pages, then the one person.
    expect(selectsFor(db.from, 'persons')).toEqual([
      '*, clubs ( name )',
      '*, clubs ( name )',
      'event_id',
      '*, clubs ( name )',
    ]);
    expect(selectsFor(db.from, 'registrations')).toEqual([REGISTRATIONS]);
  });

  it('a caller of another club reads nothing', async () => {
    const { db, persons, registrations, req } = world();
    await expect(persons.list(EVENT, req)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(persons.getOne(ANNA, req)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(registrations.list(TOURNAMENT, req)).rejects.toBeInstanceOf(ForbiddenException);
    expect(selectsFor(db.from, 'persons')).toEqual(['event_id']);
    expect(selectsFor(db.from, 'registrations')).toEqual([]);
  });
});
