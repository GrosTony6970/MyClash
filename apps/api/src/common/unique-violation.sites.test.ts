/**
 * A sentence about a duplicate ("this name is taken") is told by the database's code, 23505, never by
 * its text, and by the constraint's name too where the table has another one. One case per site.
 */
import { BadRequestException, ConflictException, HttpException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../modules/auth/auth.service';
import { CustomRulesetsService } from '../modules/admin/custom-rulesets/custom-rulesets.service';
import { LeagueScoringSystemsService } from '../modules/admin/league-scoring-systems/league-scoring-systems.service';
import { WeaponsAdminService } from '../modules/admin/weapons/weapons-admin.service';
import { EventsService } from '../modules/events/events.service';
import { FightersService } from '../modules/fighters/fighters.service';
import { GlobalPersonResolverService } from '../modules/identity/global-person-resolver.service';
import { LeaguesService } from '../modules/leagues/leagues.service';
import { fighterStatusDouble } from '../modules/matches/fighter-status.fixtures';
import { RegistrationsService } from '../modules/registrations/registrations.service';
import { createRulesetRegistry } from '../modules/rulesets/ruleset-registry';
import { VenuesService } from '../modules/venues/venues.service';
import { isUniqueViolation } from './database-failed';
import { OwnWordsError } from './log-reason';
import { mockSupabase, type ChainResult, type TableSeed } from './testing/supabase-chain';
import { quietFailedCalls } from './testing/quiet-failed-calls';

interface Failed {
  code: string;
  message: string;
}
interface Site {
  name: string;
  /** The constraint the sentence is about, when the table has more than one. */
  key?: string;
  press: (failed: Failed) => Promise<unknown>;
  /** The sentence, or the code, of the refusal. */
  says: string;
  kind?: typeof ConflictException | typeof BadRequestException;
}

const refused = (error: Failed): ChainResult => ({ data: null, error });
const NONE: ChainResult = { data: null, error: null };
const overTables = (tables: Record<string, TableSeed>) => ({
  service: mockSupabase(tables).service,
});
const ANY_ROLE = { assertOrgRole: vi.fn(async () => undefined) };

const rulesets = (custom_rulesets: ChainResult, versions: ChainResult = NONE) =>
  new CustomRulesetsService(
    overTables({ custom_rulesets, custom_ruleset_versions: versions, audit_log: NONE }) as never,
    createRulesetRegistry(),
  );
const RULESET = {
  name: 'Open',
  scoreFormula: { type: 'var', name: 'victories' },
  constants: { pointsPerVictory: 3, pointsPerTie: 1, pointsPerLoss: 0, doublePenalty: 0 },
  tiebreakers: [{ variable: 'victories', direction: 'desc' }],
  targets: [{ key: 'head', label: 'Head', points: 1 }],
} as never;

const venues = (table: string, failed: Failed) => {
  const tables = { venues: NONE, venue_areas: NONE, venue_lices: NONE, [table]: refused(failed) };
  const service = new VenuesService(overTables(tables) as never, ANY_ROLE as never);
  Object.assign(service as object, {
    assertCanManageVenue: async () => 'org-1',
    assertCanManageArea: async () => 'v-1',
  });
  return service;
};

const registrations = (answers: ChainResult[]) =>
  new RegistrationsService(
    mockSupabase({
      persons: { data: { id: 'anna', global_person_id: 'g-anna' }, error: null },
      tournaments: { data: { max_participants: null, max_waitlist: null }, error: null },
      registrations: answers,
    }) as never,
    { resolveOrCreateGlobalPerson: vi.fn() } as never,
    fighterStatusDouble(),
    { assertTournamentResultsOpen: vi.fn() } as never,
  );
const ONE_ENTRY = 'registrations_tournament_id_person_id_key';

const EMAIL_KEY = 'global_persons_email_lower_idx';
const HEMA_KEY = 'global_persons_hema_ratings_id_live_idx';
const PERSON = { givenName: 'Ada', familyName: 'Liddell', isFighter: true } as never;
const fighters = (answers: ChainResult[]) =>
  new FightersService(overTables({ global_persons: answers }) as never, {} as never);

const league = (failed: Failed) => {
  const source: ChainResult = { data: { id: 'l-1', name: 'League' }, error: null };
  const service = new LeaguesService(
    overTables({
      platform_roles: NONE,
      leagues: [source, { data: [], error: null }, refused(failed)],
    }) as never,
    ANY_ROLE as never,
    {} as never,
  );
  vi.spyOn(service, 'assertCanManageLeague').mockResolvedValue(undefined);
  return service;
};

/** The service with its private parts given, for one method of it, a private one too. */
const bare = (of: { prototype: object }, parts: object) =>
  Object.assign(Object.create(of.prototype) as object, parts) as Record<
    'createCodedFork' | 'requestGlobalPersonClaim' | 'completeClaim',
    (...args: unknown[]) => Promise<unknown>
  >;

const SITES: Site[] = [
  {
    name: 'a scoring ruleset',
    press: (failed) => rulesets(refused(failed)).create(RULESET, 'actor'),
    says: 'already exists',
    kind: ConflictException,
  },
  {
    name: "an organisation's ruleset",
    press: (failed) => rulesets(refused(failed)).createForOrg('org-1', RULESET, 'actor'),
    says: 'already exists',
    kind: ConflictException,
  },
  {
    name: "a Tournament's fork of a built-in",
    press: (failed) =>
      bare(EventsService, {
        supabase: overTables({ custom_rulesets: refused(failed) }),
        registry: createRulesetRegistry(),
        systemRulesetName: async () => 'TF_v1',
      }).createCodedFork({ ruleset_config: {} }, 'TF_v1', '1.0.0', 'org-1', 'actor'),
    says: 'already exists',
    kind: ConflictException,
  },
  {
    name: 'a League scoring system',
    press: (failed) =>
      new LeagueScoringSystemsService(
        overTables({
          league_scoring_systems: refused(failed),
          platform_roles: { data: { role: 'super_admin' }, error: null },
        }) as never,
      ).create({ code: 'top_8', name: 'Top 8', pointsByRank: { 1: 10 } } as never, 'actor'),
    says: 'already exists',
    kind: ConflictException,
  },
  {
    name: 'a weapon',
    press: (failed) =>
      new WeaponsAdminService(
        overTables({ weapon_catalog: [{ data: [], error: null }, refused(failed)] }) as never,
      ).create({ name: 'Rapier' } as never, 'actor'),
    says: 'already exists',
    kind: ConflictException,
  },
  {
    name: 'a League',
    press: (failed) => {
      const service = league(failed);
      const leagues = overTables({ leagues: refused(failed) });
      Object.assign(service, { supabase: leagues, isPlatformStaffAdmin: async () => true });
      return service.create({ name: 'L', slug: 'l', seasonYear: 2027 } as never, 'actor');
    },
    says: 'League slug exists',
    kind: ConflictException,
  },
  {
    name: "a League's next season",
    press: (failed) => league(failed).clone('l-1', { seasonYear: 2027 }, 'actor'),
    says: 'League slug exists',
    kind: ConflictException,
  },
  {
    name: 'a venue',
    press: (failed) => venues('venues', failed).create('org-1', { name: 'Hall' } as never, 'u'),
    says: 'already exists in this organization',
    kind: ConflictException,
  },
  {
    name: "a venue's edit",
    press: (failed) => venues('venues', failed).update('v-1', { name: 'Hall' } as never, 'u'),
    says: 'already exists in this organization',
    kind: ConflictException,
  },
  {
    name: 'an area',
    press: (failed) => venues('venue_areas', failed).createArea('v-1', { name: 'A' } as never, 'u'),
    says: 'already exists in this venue',
    kind: ConflictException,
  },
  {
    name: "an area's edit",
    press: (failed) => venues('venue_areas', failed).updateArea('a-1', { name: 'A' } as never, 'u'),
    says: 'already exists in this venue',
    kind: ConflictException,
  },
  {
    name: "a venue's piste",
    press: (failed) => venues('venue_lices', failed).createLice('v-1', { name: '1' } as never, 'u'),
    says: 'already exists in this venue',
    kind: ConflictException,
  },
  {
    name: 'an entry',
    key: ONE_ENTRY,
    press: (failed) =>
      registrations([refused(failed)]).create('t-1', { personId: 'anna', bibNumber: 7 }),
    says: 'already registered in this tournament',
    kind: BadRequestException,
  },
  {
    name: 'a place on the waitlist',
    key: ONE_ENTRY,
    press: (failed) =>
      registrations([NONE, refused(failed)]).addToWaitlist('t-1', { personId: 'anna' }),
    says: 'already registered or on the waitlist',
    kind: BadRequestException,
  },
  {
    name: 'a new profile',
    key: EMAIL_KEY,
    press: (failed) => fighters([refused(failed)]).createGlobalPerson(PERSON),
    says: 'email_in_use',
    kind: ConflictException,
  },
  {
    name: "a profile's edit",
    key: EMAIL_KEY,
    press: (failed) =>
      fighters([
        { data: { id: 'g-1', is_fighter: true }, error: null },
        refused(failed),
      ]).updateGlobalPerson('g-1', { email: 'ada@example.org' } as never),
    says: 'email_in_use',
    kind: ConflictException,
  },
  {
    name: "a new Fighter's number",
    key: HEMA_KEY,
    press: (failed) =>
      fighters([refused(failed)]).create({ ...(PERSON as object), displayName: 'Ada' } as never),
    says: 'hema_ratings_id_taken',
    kind: ConflictException,
  },
  {
    name: "an owner's number",
    key: HEMA_KEY,
    press: (failed) => fighters([refused(failed)]).update('g-1', { hemaRatingsId: '1234' }),
    says: 'hema_ratings_id_taken',
    kind: ConflictException,
  },
  {
    name: "a new profile's number",
    key: HEMA_KEY,
    press: (failed) => fighters([refused(failed)]).createGlobalPerson(PERSON),
    says: 'hema_ratings_id_taken',
    kind: ConflictException,
  },
  {
    name: "a profile's number, edited by a super admin",
    key: HEMA_KEY,
    press: (failed) =>
      fighters([
        { data: { id: 'g-1', is_fighter: true }, error: null },
        refused(failed),
      ]).updateGlobalPerson('g-1', { hemaRatingsId: '1234' } as never),
    says: 'hema_ratings_id_taken',
    kind: ConflictException,
  },
  {
    name: 'a profile made from a roster row',
    key: EMAIL_KEY,
    press: (failed) =>
      new GlobalPersonResolverService(
        overTables({
          global_persons: [{ data: [], error: null }, refused(failed), { data: [], error: null }],
          persons: { data: [], error: null },
        }) as never,
      ).resolveOrCreateGlobalPerson({
        givenName: 'Ada',
        familyName: 'Liddell',
        clubId: null,
        hemaRatingsId: null,
        dateOfBirth: null,
        email: 'ada@example.org',
        genderCategory: null,
      }),
    says: 'is already linked to another global profile',
    kind: BadRequestException,
  },
  {
    name: 'a claim of a profile with no address',
    press: (failed) =>
      bare(AuthService, {
        supabase: overTables({
          global_persons: { data: { id: 'g-1', email: null }, error: null },
          global_person_claim_requests: refused(failed),
        }),
        extractToken: () => 'token',
        requestAuthUser: async () => ({ id: 'u-1' }),
        isPubliclyKnown: async () => true,
      }).requestGlobalPersonClaim({}, 'g-1'),
    says: 'already_pending',
    kind: BadRequestException,
  },
];

const thrownBy = (call: Promise<unknown>) =>
  call.then(
    (answer) => answer,
    (failure: unknown) => failure,
  );
const wordsOf = (failure: unknown) => JSON.stringify((failure as HttpException).getResponse?.());

describe.each(SITES)('a duplicate of $name', ({ key, press, says, kind }) => {
  beforeEach(quietFailedCalls);
  afterEach(() => vi.restoreAllMocks());

  it('is told by the code, whatever the text says', async () => {
    const failure = await thrownBy(press({ code: '23505', message: key ? `x "${key}"` : 'x' }));
    expect(failure).toBeInstanceOf(kind);
    expect(wordsOf(failure)).toContain(says);
  });

  it('is not told by the text: another code is a fault', async () => {
    const message = `duplicate key value violates unique constraint "${key ?? 'some_key'}"`;
    const failure = await thrownBy(press({ code: '57014', message }));
    expect(failure).toBeInstanceOf(Error);
    expect(wordsOf(failure) ?? '').not.toContain(says);
    if (!(failure instanceof HttpException)) expect(failure).toBeInstanceOf(OwnWordsError);
  });
});

describe.each(SITES.filter((site) => site.key))('a duplicate of $name', ({ press }) => {
  beforeEach(quietFailedCalls);
  afterEach(() => vi.restoreAllMocks());

  it('is not told of another constraint of the table', async () => {
    const message = 'duplicate key value violates unique constraint "another_key"';
    const failure = await thrownBy(press({ code: '23505', message }));
    expect(failure).toBeInstanceOf(BadRequestException);
    expect(wordsOf(failure)).toContain('database_refused');
  });
});

describe('a duplicate that is an answer', () => {
  beforeEach(quietFailedCalls);
  afterEach(() => vi.restoreAllMocks());

  const snapshot = (failed: Failed) =>
    (
      rulesets(NONE, refused(failed)) as never as {
        snapshotVersion: (row: object, actor: string) => Promise<void>;
      }
    ).snapshotVersion({ id: 'r-1', version: '1.0.0' }, 'actor');

  it('a version already snapshotted is kept as it is', async () => {
    await expect(snapshot({ code: '23505', message: 'x' })).resolves.toBeUndefined();
  });

  it('any other failure of the snapshot is one, whatever its text says', async () => {
    await expect(snapshot({ code: '57014', message: 'unique duplicate' })).rejects.toBeInstanceOf(
      OwnWordsError,
    );
  });

  it("an account's second roster row of an Event is told by its constraint", async () => {
    const claim = (failed: Failed) =>
      bare(AuthService, { supabase: overTables({ persons: refused(failed) }) }).completeClaim(
        'u-1',
        'ada@example.org',
        'p-1',
        'ada@example.org',
      );
    const message = 'violates "persons_event_id_claimed_by_user_id_key"';
    await expect(claim({ code: '23505', message })).resolves.toEqual({
      refusal: 'already_at_event',
    });
    await expect(claim({ code: '57014', message })).rejects.toThrow();
    await expect(claim({ code: '23505', message: 'another_key' })).rejects.toThrow();
  });
});

describe('isUniqueViolation', () => {
  it('asks the code, then the constraint when one is named', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isUniqueViolation({ code: '23505', message: 'of "a_key"' }, 'a_key')).toBe(true);
    expect(isUniqueViolation({ code: '23505', message: 'of "b_key"' }, 'a_key')).toBe(false);
    expect(isUniqueViolation({ code: '23505' }, 'a_key')).toBe(false);
    expect(isUniqueViolation({ code: '23503', message: 'duplicate a_key' }, 'a_key')).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });
});
