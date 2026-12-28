import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { EventKind } from '@myclash/types';
import {
  filtersFor,
  mockSupabase as seededSupabase,
  queriedTables,
  selectsFor,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { UpdateMyFighterProfileDto } from './dto/fighters.dto';
import { FightersService, parseBoolCell } from './fighters.service';
import { buildRefereeStats, type RefereeAssignmentInput } from './referee-stats';

// ── Mocks ──────────────────────────────────────────────────────────────────

const fromMock = vi.fn();
const mockSupabase = { service: { from: fromMock }, anon: {} };

function makeChain(result: unknown) {
  const chain = {
    select: vi.fn() as ReturnType<typeof vi.fn>,
    eq: vi.fn() as ReturnType<typeof vi.fn>,
    or: vi.fn() as ReturnType<typeof vi.fn>,
    ilike: vi.fn() as ReturnType<typeof vi.fn>,
    order: vi.fn() as ReturnType<typeof vi.fn>,
    insert: vi.fn() as ReturnType<typeof vi.fn>,
    update: vi.fn() as ReturnType<typeof vi.fn>,
    delete: vi.fn() as ReturnType<typeof vi.fn>,
    in: vi.fn() as ReturnType<typeof vi.fn>,
    upsert: vi.fn() as ReturnType<typeof vi.fn>,
    // Adding a builder method here is safe: the ordered mockReturnValueOnce
    // sequences below are positional on `fromMock`, not on chain methods.
    is: vi.fn() as ReturnType<typeof vi.fn>,
    range: vi.fn() as ReturnType<typeof vi.fn>,
    limit: vi.fn() as ReturnType<typeof vi.fn>,
    maybeSingle: vi.fn().mockResolvedValue(result),
    single: vi.fn().mockResolvedValue(result),
  };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.or.mockReturnValue(chain);
  chain.ilike.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.insert.mockReturnValue(chain);
  chain.update.mockReturnValue(chain);
  chain.delete.mockReturnValue(chain);
  chain.in.mockReturnValue(chain);
  chain.upsert.mockReturnValue(chain);
  chain.is.mockReturnValue(chain);
  chain.range.mockReturnValue(chain);
  chain.limit.mockReturnValue(chain);
  return chain;
}

/**
 * A chain that also resolves when awaited directly.
 *
 * `list()` does `await q` on the builder rather than calling `.maybeSingle()`,
 * so a chain awaitable only through maybeSingle/single yields `undefined` and
 * every list assertion silently passes on an empty array.
 */
function makeAwaitableChain(result: unknown) {
  const chain = makeChain(result) as ReturnType<typeof makeChain> & { then: unknown };
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return chain;
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe('FightersService', () => {
  let service: FightersService;

  beforeEach(() => {
    vi.clearAllMocks();
    fromMock.mockReturnValue(makeChain({ data: null, error: null }));
    service = new FightersService(mockSupabase as never, {} as never);
  });

  describe('promote', () => {
    it('throws NotFoundException when person does not exist', async () => {
      const chain = makeChain({ data: null, error: null });
      chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      fromMock.mockReturnValue(chain);

      await expect(service.promote({ personId: 'nonexistent-person' }, 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ForbiddenException when claimed user does not own the Person', async () => {
      const chain = makeChain({ data: null, error: null });
      chain.maybeSingle.mockResolvedValue({
        data: {
          id: 'person-1',
          given_name: 'Jean',
          family_name: 'Dupont',
          email: 'jean@example.com',
          club_id: null,
          claimed_by_user_id: 'user-A', // owned by user-A
          global_person_id: null,
        },
        error: null,
      });
      fromMock.mockReturnValue(chain);

      // user-B tries to promote person owned by user-A
      await expect(service.promote({ personId: 'person-1' }, 'user-B')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('creates a Fighter when claimed user owns the Person', async () => {
      const personChain = makeChain({ data: null, error: null });
      personChain.maybeSingle.mockResolvedValue({
        data: {
          id: 'person-1',
          given_name: 'Jean',
          family_name: 'Dupont',
          email: 'jean@example.com',
          club_id: null,
          claimed_by_user_id: 'user-1',
          global_person_id: null,
        },
        error: null,
      });

      const insertChain = makeChain({ data: null, error: null });
      insertChain.single.mockResolvedValue({
        data: { id: 'fighter-new', slug: 'jean-dupont-abc', display_name: 'Jean Dupont' },
        error: null,
      });

      const updateChain = makeChain({ data: null, error: null });
      updateChain.eq.mockResolvedValue({ data: null, error: null });

      fromMock
        .mockReturnValueOnce(personChain) // persons select
        .mockReturnValueOnce(insertChain) // fighters insert
        .mockReturnValueOnce(updateChain); // persons update

      const result = await service.promote({ personId: 'person-1' }, 'user-1');
      expect((result as { id: string }).id).toBe('fighter-new');
    });

    /**
     * A Person already linked to a profile. Claiming a roster row does not hand
     * over the profile it is linked to (ruling 40): an organiser can link a row
     * to anyone's profile, so owning the row proves nothing about it. The
     * caller's row and the linked profile are each seeded LAST, behind another,
     * so a read that lost its `.eq('id', …)` matches two rows and fails instead
     * of deciding.
     */
    describe('a Person already linked to a profile', () => {
      /** `profiles` is the table's rows, or one canned answer to every read. */
      const promoteLinkedTo = (linkedId: string, profiles: SupabaseRow[] | ChainResult) => {
        const person = (id: string, owner: string, linked: string) => ({
          id,
          given_name: 'Jean',
          family_name: 'Dupont',
          email: 'jean@example.com',
          club_id: null,
          claimed_by_user_id: owner,
          global_person_id: linked,
        });
        const db = seededSupabase({
          persons: {
            rows: [
              person('person-2', 'user-2', 'global-other'),
              person('person-1', 'user-1', linkedId),
            ],
          },
          global_persons: Array.isArray(profiles) ? { rows: profiles } : profiles,
        });
        const service = new FightersService(db as never, {} as never);
        return { db, result: service.promote({ personId: 'person-1' }, 'user-1') };
      };

      it('returns the profile when it is the caller’s own', async () => {
        const { db, result } = promoteLinkedTo('global-own', [
          { id: 'global-other', claimed_by_user_id: 'user-2' },
          { id: 'global-own', slug: 'jean-dupont-old', claimed_by_user_id: 'user-1' },
        ]);

        await expect(result).resolves.toMatchObject({ id: 'global-own', slug: 'jean-dupont-old' });
        expect(db.writes).toEqual([]);
      });

      it.each([
        ['unclaimed', null],
        ['claimed by someone else', 'user-2'],
      ])('refuses a profile %s, and writes nothing', async (_label, owner) => {
        const { db, result } = promoteLinkedTo('global-anna', [
          { id: 'global-own', claimed_by_user_id: 'user-1' },
          {
            id: 'global-anna',
            email: 'anna@example.com',
            date_of_birth: '1990-01-01',
            claimed_by_user_id: owner,
          },
        ]);

        await expect(result).rejects.toThrow(ForbiddenException);
        expect(db.writes).toEqual([]);
      });

      // A failed read is not a verdict: neither "not yours" nor a new profile.
      it('fails, and writes nothing, when the profile cannot be read', async () => {
        const { db, result } = promoteLinkedTo('global-own', {
          data: null,
          error: { message: 'statement timeout' },
        });

        await expect(result).rejects.toThrow(ServiceUnavailableException);
        expect(db.writes).toEqual([]);
      });
    });
  });

  describe('getBySlug', () => {
    it('adds HEMA Ratings profile data when Fighter is linked', async () => {
      const fighterChain = makeChain({ data: null, error: null });
      fighterChain.maybeSingle.mockResolvedValue({
        data: {
          id: 'fighter-1',
          slug: 'oscar-lindqvist',
          display_name: 'Oscar Lindqvist',
          hema_ratings_id: '990001',
        },
        error: null,
      });
      fromMock.mockReturnValue(fighterChain);
      const hemaRatings = {
        getProfile: vi.fn().mockResolvedValue({
          id: '990001',
          name: 'Oscar Lindqvist',
          club: 'Smart HEMA Clubs',
          detailsUrl: 'https://hemaratings.com/fighters/details/990001/',
          syncedAt: '2026-05-02T00:00:00.000Z',
          ratings: [
            {
              weapon: 'Longsword',
              category: "Mixed & Men's Steel Longsword",
              rank: 364,
              weightedRating: 1583.2,
              lastCompeted: '2026-03-01',
            },
          ],
        }),
      };
      service = new FightersService(
        mockSupabase as never,
        undefined as never,
        hemaRatings as never,
      );

      const result = await service.getBySlug('oscar-lindqvist');

      expect(result).toMatchObject({
        hema_ratings_id: '990001',
        hemaRatings: {
          id: '990001',
          syncedAt: '2026-05-02T00:00:00.000Z',
          ratings: [{ weapon: 'Longsword', weightedRating: 1583.2 }],
        },
      });
    });
  });

  describe('slugify (via create)', () => {
    it('generates a unique slug on create', async () => {
      const insertChain = makeChain({ data: null, error: null });
      insertChain.single.mockResolvedValue({
        data: { id: 'f-1', slug: 'jean-dupont-abc123', display_name: 'Jean Dupont' },
        error: null,
      });
      fromMock.mockReturnValue(insertChain);

      const result = await service.create({
        givenName: 'Jean',
        familyName: 'Dupont',
        displayName: 'Jean Dupont',
      });

      expect((result as { slug: string }).slug).toContain('jean-dupont');
      // A super admin's: public whatever its entries (ruling 176a).
      expect(insertChain.insert).toHaveBeenCalledWith(
        expect.objectContaining({ made_outside_roster: true }),
      );
    });
  });

  describe('global profile administration', () => {
    it('creates a global profile with club, HEMA Ratings ID, and roles', async () => {
      const insertChain = makeChain({ data: null, error: null });
      insertChain.single.mockResolvedValue({
        data: {
          id: 'global-1',
          display_name: 'Jean Dupont',
          club_id: 'club-1',
          hema_ratings_id: '990001',
          is_fighter: true,
        },
        error: null,
      });
      fromMock.mockReturnValue(insertChain);

      const result = await service.createGlobalPerson({
        givenName: 'Jean',
        familyName: 'Dupont',
        displayName: '',
        clubId: 'club-1',
        hemaRatingsId: '990001',
        isFighter: true,
        isReferee: false,
        isWorkshopParticipant: false,
      });

      expect(insertChain.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          display_name: 'Jean Dupont',
          club_id: 'club-1',
          hema_ratings_id: '990001',
          is_fighter: true,
          // Public whatever its entries (ruling 176a).
          made_outside_roster: true,
        }),
      );
      expect(result).toMatchObject({ id: 'global-1' });
    });

    it('requires at least one global profile role', async () => {
      await expect(
        service.createGlobalPerson({
          givenName: 'Jean',
          familyName: 'Dupont',
          isFighter: false,
          isReferee: false,
          isWorkshopParticipant: false,
        }),
      ).rejects.toThrow('At least one global profile role is required');
    });

    it('updates a global profile and creates a referee profile when referee is enabled', async () => {
      const existingChain = makeChain({ data: null, error: null });
      existingChain.maybeSingle.mockResolvedValue({
        data: {
          id: 'global-1',
          given_name: 'Jean',
          family_name: 'Dupont',
          display_name: 'Jean Dupont',
          is_fighter: true,
          is_referee: false,
          is_workshop_participant: false,
        },
        error: null,
      });

      const updateChain = makeChain({ data: null, error: null });
      updateChain.maybeSingle.mockResolvedValue({
        data: {
          id: 'global-1',
          display_name: 'Jean D.',
          is_fighter: true,
          is_referee: true,
        },
        error: null,
      });

      const refereeChain = makeChain({ data: null, error: null });
      fromMock
        .mockReturnValueOnce(existingChain)
        .mockReturnValueOnce(updateChain)
        .mockReturnValueOnce(refereeChain);

      const result = await service.updateGlobalPerson('global-1', {
        displayName: 'Jean D.',
        hemaRatingsId: '990001',
        isReferee: true,
      });

      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({
          display_name: 'Jean D.',
          hema_ratings_id: '990001',
          is_referee: true,
        }),
      );
      expect(refereeChain.upsert).toHaveBeenCalledWith(
        { global_person_id: 'global-1' },
        { onConflict: 'global_person_id', ignoreDuplicates: true },
      );
      expect(result).toMatchObject({ id: 'global-1', is_referee: true });
    });
  });

  describe('claimed owner profile editing', () => {
    it('returns the private claimed fighter profile with date of birth for the owner', async () => {
      const fighterChain = makeChain({ data: null, error: null });
      fighterChain.maybeSingle.mockResolvedValue({
        data: {
          id: 'fighter-1',
          slug: 'public-fighter',
          display_name: 'Public Fighter',
          claimed_by_user_id: 'user-1',
          date_of_birth: '1990-01-01',
        },
        error: null,
      });
      fromMock.mockReturnValue(fighterChain);

      await expect(service.getMyProfile('user-1')).resolves.toMatchObject({
        id: 'fighter-1',
        dateOfBirth: '1990-01-01',
      });
    });

    it('rejects updates when the claimed user does not own the fighter', async () => {
      const ownerChain = makeChain({ data: null, error: null });
      ownerChain.maybeSingle.mockResolvedValue({
        data: {
          id: 'fighter-owned-by-someone-else',
          claimed_by_user_id: 'user-2',
        },
        error: null,
      });
      fromMock.mockReturnValue(ownerChain);

      await expect(
        service.updateMyProfile('user-1', {
          fighterId: 'fighter-owned-by-someone-else',
          displayName: 'Not Mine',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    describe('the gender a Fighter sets on her profile (Call 53)', () => {
      /** The one object handed to `.update()` on `global_persons` by `PATCH me/profile`. */
      async function writtenBy(genderCategory: 'woman' | null) {
        const chain = makeChain({
          data: { id: 'fighter-1', claimed_by_user_id: 'user-1', display_name: 'Zoé' },
          error: null,
        });
        fromMock.mockReturnValue(chain);
        await service.updateMyProfile('user-1', { fighterId: 'fighter-1', genderCategory });
        expect(fromMock).toHaveBeenCalledWith('global_persons');
        expect(chain.update).toHaveBeenCalledTimes(1);
        return chain.update.mock.calls[0]?.[0];
      }

      it('writes the value she chose', async () => {
        await expect(writtenBy('woman')).resolves.toEqual({
          gender_category: 'woman',
          updated_at: expect.any(String),
        });
      });

      it('clears it with null', async () => {
        await expect(writtenBy(null)).resolves.toEqual({
          gender_category: null,
          updated_at: expect.any(String),
        });
      });

      it('refuses a value outside the three (400)', () => {
        const body = (genderCategory: unknown) =>
          UpdateMyFighterProfileDto.schema.safeParse({
            fighterId: '00000000-0000-4000-8000-000000000001',
            genderCategory,
          }).success;
        expect(body('woman')).toBe(true);
        expect(body(null)).toBe(true);
        expect(body('F')).toBe(false);
      });
    });

    it('omits date of birth from public fighter profiles', async () => {
      const fighterChain = makeChain({ data: null, error: null });
      fighterChain.maybeSingle.mockResolvedValue({
        data: {
          id: 'fighter-1',
          slug: 'public-fighter',
          display_name: 'Public Fighter',
          date_of_birth: '1990-01-01',
        },
        error: null,
      });
      fromMock.mockReturnValue(fighterChain);

      const result = await service.getBySlug('public-fighter');
      expect(result).not.toHaveProperty('date_of_birth');
      expect(result).not.toHaveProperty('dateOfBirth');
    });
  });

  describe('profile photo', () => {
    const storagePart = () => {
      const bucketApi = {
        upload: vi.fn().mockResolvedValue({ error: null }),
        getPublicUrl: vi
          .fn()
          .mockReturnValue({ data: { publicUrl: 'https://cdn.example/photo.jpg' } }),
      };
      const storage = {
        getBucket: vi.fn().mockResolvedValue({ data: { name: 'fighter-photos' }, error: null }),
        createBucket: vi.fn().mockResolvedValue({ error: null }),
        from: vi.fn().mockReturnValue(bucketApi),
      };
      (mockSupabase.service as unknown as { storage: unknown }).storage = storage;
      return { storage, bucketApi };
    };

    const png = () => ({
      buffer: Buffer.from('image-bytes'),
      filename: 'me.png',
      mimetype: 'image/png',
    });

    it('uploads the photo and writes a same-origin photo_url on the claimed global person', async () => {
      const { bucketApi } = storagePart();
      const idChain = makeChain({ data: { id: 'gp-1' }, error: null });
      const updateChain = makeChain({ data: null, error: null });
      updateChain.eq.mockResolvedValue({ data: null, error: null });
      fromMock.mockReturnValueOnce(idChain).mockReturnValueOnce(updateChain);

      const result = await service.uploadMyPhoto('user-1', png());

      // Same-origin relative path (not Supabase's absolute getPublicUrl) so the
      // photo also loads on the cross-origin admin external-display popup. The
      // path carries the person id + a timestamped filename.
      const photoUrlPattern =
        /^\/storage\/v1\/object\/public\/fighter-photos\/fighters\/gp-1\/photo-\d+\.png$/u;
      expect(result.url).toMatch(photoUrlPattern);
      expect(bucketApi.upload).toHaveBeenCalledOnce();
      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({ photo_url: expect.stringMatching(photoUrlPattern) }),
      );
    });

    it('throws NotFoundException when no global person is linked', async () => {
      storagePart();
      fromMock.mockReturnValue(makeChain({ data: null, error: null }));
      await expect(service.uploadMyPhoto('user-1', png())).rejects.toThrow(NotFoundException);
    });

    it('rejects an empty upload', async () => {
      storagePart();
      fromMock.mockReturnValue(makeChain({ data: { id: 'gp-1' }, error: null }));
      await expect(
        service.uploadMyPhoto('user-1', {
          buffer: Buffer.alloc(0),
          filename: 'x.png',
          mimetype: 'image/png',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a non-image mime type', async () => {
      storagePart();
      fromMock.mockReturnValue(makeChain({ data: { id: 'gp-1' }, error: null }));
      await expect(
        service.uploadMyPhoto('user-1', {
          buffer: Buffer.from('x'),
          filename: 'x.gif',
          mimetype: 'image/gif',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('clears photo_url on remove', async () => {
      const idChain = makeChain({ data: { id: 'gp-1' }, error: null });
      const updateChain = makeChain({ data: null, error: null });
      updateChain.eq.mockResolvedValue({ data: null, error: null });
      fromMock.mockReturnValueOnce(idChain).mockReturnValueOnce(updateChain);

      const result = await service.removeMyPhoto('user-1');

      expect(result).toEqual({ url: null });
      expect(updateChain.update).toHaveBeenCalledWith(expect.objectContaining({ photo_url: null }));
    });
  });

  describe('mapRefereeAssignments — unrated-event exclusion', () => {
    type Mapper = { mapRefereeAssignments: (refereed: unknown[]) => RefereeAssignmentInput[] };

    // One person on one completed bout, shaped like the embed in fetchRefereedBouts
    // (matches → phases → tournaments → events).
    const assignmentRow = (over: { matchId: string; eventId: string; kind: EventKind }) => ({
      personId: 'gp-1',
      role: 'arbitre_declarant',
      bout: {
        id: over.matchId,
        scheduled_at: null,
        pool_id: null,
        lice_id: null,
        pools: null,
        bracket_slots: null,
        phases: {
          type: 'pool',
          config_json: null,
          tournaments: {
            id: 't1',
            name: 'Longsword',
            weapon: 'longsword',
            status: 'completed',
            events: { id: over.eventId, name: 'Event', event_kind: over.kind, status: 'completed' },
          },
        },
      },
    });

    it('drops test AND club assignments, so referee career stats never count them', () => {
      const rows = [
        assignmentRow({ matchId: 'm-real', eventId: 'e-real', kind: 'standard' }),
        assignmentRow({ matchId: 'm-test', eventId: 'e-test', kind: 'test' }),
        assignmentRow({ matchId: 'm-club', eventId: 'e-club', kind: 'club' }),
      ];

      const mapped = (service as unknown as Mapper).mapRefereeAssignments(rows);
      // Both unrated kinds are dropped by the mapper (mirrors the fighter career
      // exclusion); only the standard-event match survives. Club events are
      // publicly visible but never rated — that split is the whole point.
      expect(mapped.map((a) => a.matchId)).toEqual(['m-real']);

      // …and it cascades to the derived stats: totalMatches/eventsWorked exclude it.
      const stats = buildRefereeStats({
        userId: 'gp-1',
        assignments: mapped,
        durations: [],
        penalties: [],
      });
      expect(stats.totalMatches).toBe(1);
      expect(stats.eventsWorked).toBe(1);
    });

    // The history tree groups the Pool bouts of a Tournament by pool round (S2 part 2's T19 gap).
    it('carries the pool round of a Pool bout, and none for a bracket bout', () => {
      const pool = (matchId: string, round: number | null) => {
        const row = assignmentRow({ matchId, eventId: 'e-real', kind: 'standard' });
        return { ...row, bout: { ...row.bout, phases: { ...row.bout.phases, round } } };
      };
      const bracket = assignmentRow({ matchId: 'm-bracket', eventId: 'e-real', kind: 'standard' });
      bracket.bout.phases.type = 'single_elim';
      const rows = [pool('m-r2', 2), pool('m-old', null), bracket];

      const mapped = (service as unknown as Mapper).mapRefereeAssignments(rows);
      expect(mapped.map((a) => [a.matchId, a.poolRound])).toEqual([
        ['m-r2', 2],
        // A Pool phase with no round (an archive made before 0313) is round 1.
        ['m-old', 1],
        ['m-bracket', null],
      ]);
      const stats = buildRefereeStats({
        userId: 'gp-1',
        assignments: mapped,
        durations: [],
        penalties: [],
        includePrivateDetails: true,
      });
      expect(stats.history?.map((entry) => entry.poolRound)).toEqual([2, 1, null]);
    });
  });
});

describe('parseBoolCell', () => {
  it('treats empty / missing values as false', () => {
    expect(parseBoolCell(undefined)).toBe(false);
    expect(parseBoolCell(null)).toBe(false);
    expect(parseBoolCell('')).toBe(false);
    expect(parseBoolCell('   ')).toBe(false);
  });

  it('parses numeric truthy / falsy', () => {
    expect(parseBoolCell('1')).toBe(true);
    expect(parseBoolCell('0')).toBe(false);
  });

  it('parses textual booleans case-insensitively', () => {
    expect(parseBoolCell('true')).toBe(true);
    expect(parseBoolCell('TRUE')).toBe(true);
    expect(parseBoolCell('True')).toBe(true);
    expect(parseBoolCell('false')).toBe(false);
    expect(parseBoolCell('FALSE')).toBe(false);
    expect(parseBoolCell('False')).toBe(false);
  });

  it('parses yes/no for spreadsheet ergonomics', () => {
    expect(parseBoolCell('yes')).toBe(true);
    expect(parseBoolCell('YES')).toBe(true);
    expect(parseBoolCell('no')).toBe(false);
    expect(parseBoolCell('NO')).toBe(false);
    // A French file (O18).
    expect(parseBoolCell('Oui')).toBe(true);
    expect(parseBoolCell('vrai')).toBe(true);
    expect(parseBoolCell('non')).toBe(false);
  });

  it('returns false for unrecognised values rather than leaking truthiness', () => {
    expect(parseBoolCell('maybe')).toBe(false);
    expect(parseBoolCell('2')).toBe(false);
    expect(parseBoolCell('-1')).toBe(false);
  });
});

describe('public fighter projection', () => {
  let service: FightersService;

  /** The column list handed to PostgREST for the first global_persons query. */
  function selectedColumns(): string {
    const chain = fromMock.mock.results[0]?.value as { select: { mock: { calls: unknown[][] } } };
    return String(chain.select.mock.calls[0]?.[0] ?? '');
  }

  /**
   * A row carrying every column global_persons actually has, plus one that does
   * not exist yet. The unknown column is the point: it stands in for the next
   * column somebody adds, and the old deny-list projection published exactly
   * that on the day it landed.
   */
  const FULL_ROW = {
    id: 'gp-1',
    slug: 'jean-dupont',
    display_name: 'Jean Dupont',
    given_name: 'Jean',
    family_name: 'Dupont',
    club_id: 'club-1',
    photo_url: 'https://cdn/x.jpg',
    hema_ratings_id: 'hr-1',
    country_code: 'FR',
    gender_category: 'woman',
    date_of_birth: '1990-01-01',
    bio: 'A bio',
    alias: 'JD',
    website_url: 'https://x',
    instagram_url: 'https://ig',
    youtube_url: 'https://yt',
    practicing_since_year: 2015,
    public_visibility: {},
    // Never public.
    email: 'jean@example.com',
    claimed_by_user_id: 'user-1',
    merged_into_id: null,
    deleted_at: null,
    account_deleted_at: null,
    created_at: '2024-01-01',
    updated_at: '2024-01-02',
    is_fighter: true,
    is_referee: true,
    is_instructor: false,
    is_workshop_participant: false,
    is_referee_event_managed: false,
    // The column that does not exist yet.
    a_column_added_next_quarter: 'oops',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new FightersService(mockSupabase as never, {} as never);
  });

  async function listOne(row: Record<string, unknown> = FULL_ROW) {
    fromMock.mockReturnValue(makeAwaitableChain({ data: [row], error: null }));
    const rows = (await service.list({} as never, { everyProfile: true })) as Array<
      Record<string, unknown>
    >;
    return rows[0] ?? {};
  }

  it('drops a column the allow-list does not name', async () => {
    // The assertion that kills the CLASS rather than the instance. Any
    // "not.toContain('email')" test passes forever while the next column ships
    // on arrival; this one does not.
    const out = await listOne();
    expect(out['a_column_added_next_quarter']).toBeUndefined();
  });

  it('never returns contact or account PII', async () => {
    const out = await listOne();
    for (const field of ['email', 'claimed_by_user_id']) {
      expect(out[field]).toBeUndefined();
    }
  });

  it('never returns merge, erasure or role bookkeeping', async () => {
    const out = await listOne();
    for (const field of [
      'merged_into_id',
      'deleted_at',
      'account_deleted_at',
      'created_at',
      'updated_at',
      'is_fighter',
      'is_referee',
      'is_instructor',
      'is_workshop_participant',
      'is_referee_event_managed',
    ]) {
      expect(out[field]).toBeUndefined();
    }
  });

  it('never returns the visibility map it was configured by', async () => {
    // Publishing it would tell any reader exactly which fields a person chose
    // to hide -- which is most of what hiding them was meant to prevent.
    expect((await listOne())['public_visibility']).toBeUndefined();
  });

  it('reports an erased account as a boolean, never as a date', async () => {
    const live = await listOne();
    expect(live['accountDeleted']).toBe(false);

    const erased = await listOne({ ...FULL_ROW, account_deleted_at: '2026-02-03T10:00:00Z' });
    expect(erased['accountDeleted']).toBe(true);
    expect(erased['account_deleted_at']).toBeUndefined();
  });

  it('reports indexability as one derived boolean, never the four inputs', async () => {
    // Publishing them separately would tell any reader which of "not a
    // fighter", "never claimed" and "opted out" applied to a named person.
    const out = await listOne({
      ...FULL_ROW,
      is_fighter: true,
      claimed_by_user_id: 'user-1',
      listed_in_directory: true,
      search_indexable: true,
    });
    expect(out['indexable']).toBe(true);
    for (const field of ['listed_in_directory', 'search_indexable', 'claimed_by_user_id']) {
      expect(out[field]).toBeUndefined();
    }
  });

  it('is not indexable when the second choice was never made', async () => {
    const out = await listOne({
      ...FULL_ROW,
      claimed_by_user_id: 'user-1',
      listed_in_directory: true,
      search_indexable: false,
    });
    expect(out['indexable']).toBe(false);
  });

  it('is not indexable for an unclaimed import', async () => {
    const out = await listOne({
      ...FULL_ROW,
      claimed_by_user_id: null,
      listed_in_directory: true,
      search_indexable: true,
    });
    expect(out['indexable']).toBe(false);
  });

  it('still returns what the public surfaces read', async () => {
    const out = await listOne();
    for (const field of [
      'id',
      'slug',
      'display_name',
      'given_name',
      'family_name',
      'photo_url',
      'country_code',
      'hema_ratings_id',
      'bio',
    ]) {
      expect(out[field]).toBeDefined();
    }
  });

  it('honours a hidden field even though the column was selected', async () => {
    // The gate needs the column present to withhold it, so "selected" and
    // "published" are different questions and both have to be right.
    const out = await listOne({ ...FULL_ROW, public_visibility: { bio: false, links: false } });
    expect(out['bio']).toBeUndefined();
    expect(out['website_url']).toBeUndefined();
    expect(out['instagram_url']).toBeUndefined();
    expect(out['display_name']).toBe('Jean Dupont');
  });

  it('hides date_of_birth by default and only by default', async () => {
    expect((await listOne())['date_of_birth']).toBeUndefined();
    const optedIn = await listOne({ ...FULL_ROW, public_visibility: { dateOfBirth: true } });
    expect(optedIn['date_of_birth']).toBe('1990-01-01');
  });

  it('hides gender_category by default and only by default (ruling 1318)', async () => {
    // Zoé sets "woman" so Paris's team passes its women rule. Before 1318 every visitor of her
    // public profile read it; now only she decides.
    expect((await listOne())['gender_category']).toBeUndefined();
    const optedIn = await listOne({ ...FULL_ROW, public_visibility: { gender: true } });
    expect(optedIn['gender_category']).toBe('woman');
  });

  it('asks PostgREST for named columns, never a star', async () => {
    // Belt to the projection's braces: without this the row still crosses the
    // wire from the database in full, and any future code path that forgets to
    // project has the whole row to hand.
    await listOne();
    expect(selectedColumns()).not.toContain('*');
    expect(selectedColumns()).toContain('display_name');
  });

  it('carries the club embed through', async () => {
    const out = await listOne({ ...FULL_ROW, clubs: { name: 'Garde Noire', slug: 'garde-noire' } });
    expect(out['clubs']).toEqual({ name: 'Garde Noire', slug: 'garde-noire' });
  });
});

describe('public fighter reads exclude merged and erased identities', () => {
  let service: FightersService;

  /** Columns the Nth global_persons query filtered to null. */
  function nulledColumns(queryIndex = 0): string[] {
    const chain = fromMock.mock.results[queryIndex]?.value as {
      is: { mock: { calls: unknown[][] } };
    };
    return (chain.is?.mock.calls ?? []).map((call) => String(call[0])).sort();
  }

  const EXPECTED = ['account_deleted_at', 'deleted_at', 'merged_into_id'];

  beforeEach(() => {
    vi.clearAllMocks();
    service = new FightersService(mockSupabase as never, {} as never);
  });

  it('list() excludes them', async () => {
    fromMock.mockReturnValue(makeAwaitableChain({ data: [], error: null }));
    await service.list({} as never, { everyProfile: true });
    expect(nulledColumns()).toEqual(EXPECTED);
  });

  it('list() bounds the page instead of dumping the table', async () => {
    // With no query at all this returned every global_persons row plus a club
    // embed for each, in one response.
    const chain = makeAwaitableChain({ data: [], error: null });
    fromMock.mockReturnValue(chain);
    await service.list({} as never, { everyProfile: true });
    expect(chain.range).toHaveBeenCalledWith(0, 23);

    vi.clearAllMocks();
    const paged = makeAwaitableChain({ data: [], error: null });
    fromMock.mockReturnValue(paged);
    await service.list({ limit: 10, offset: 30 } as never, { everyProfile: true });
    expect(paged.range).toHaveBeenCalledWith(30, 39);
  });

  it('list() clamps an over-large limit rather than trusting the caller', async () => {
    const chain = makeAwaitableChain({ data: [], error: null });
    fromMock.mockReturnValue(chain);
    await service.list({ limit: 5000 } as never, { everyProfile: true });
    expect(chain.range).toHaveBeenCalledWith(0, 49);
  });

  it('getBySlug() excludes them', async () => {
    fromMock.mockReturnValue(makeAwaitableChain({ data: null, error: null }));
    await expect(service.getBySlug('jean-dupont')).rejects.toThrow(NotFoundException);
    expect(nulledColumns()).toEqual(EXPECTED);
  });

  it('the fuzzy hydrate re-applies them rather than trusting the RPC id list', async () => {
    // The load-bearing case. lookup_global_persons filters deleted_at and
    // merged_into_id but has never known about account_deleted_at, and the
    // hydrate was a bare .in('id', ids) -- so the fuzzy branch and the ilike
    // branch returned different row sets for the same conceptual query,
    // decided by how many characters the reader had typed.
    const rpc = vi.fn().mockResolvedValue({ data: [{ id: 'gp-1' }], error: null });
    const supabase = { service: { from: fromMock, rpc }, anon: {} };
    const local = new FightersService(supabase as never, {} as never);

    fromMock.mockReturnValue(makeAwaitableChain({ data: [], error: null }));
    await local.list({ q: 'dupont' } as never, { everyProfile: true });

    expect(rpc).toHaveBeenCalledWith('lookup_global_persons', expect.anything());
    expect(nulledColumns()).toEqual(EXPECTED);
  });
});

describe('update() directory listing', () => {
  let service: FightersService;

  /** The object handed to .update() for the one global_persons write. */
  function written(): Record<string, unknown> {
    const chain = fromMock.mock.results[0]?.value as { update: { mock: { calls: unknown[][] } } };
    return (chain.update.mock.calls[0]?.[0] ?? {}) as Record<string, unknown>;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    fromMock.mockReturnValue(makeAwaitableChain({ data: { id: 'gp-1' }, error: null }));
    service = new FightersService(mockSupabase as never, {} as never);
  });

  it('stamps listing_changed_at when either flag is touched', async () => {
    // Without it, "listed" reads the same whether somebody agreed or never
    // looked -- which is the exact distinction this slice exists to record.
    await service.update('gp-1', { listedInDirectory: false } as never);
    expect(written()['listing_changed_at']).toBeTypeOf('string');
  });

  it('does not stamp it when neither flag is in the payload', async () => {
    await service.update('gp-1', { bio: 'hello' } as never);
    expect(written()['listing_changed_at']).toBeUndefined();
    expect(written()['listed_in_directory']).toBeUndefined();
  });

  it('un-indexes when un-listing, rather than letting the CHECK reject it', async () => {
    // The nesting is enforced by a CHECK, so an un-listing that left
    // search_indexable true would violate it -- surfacing to the user as a 500
    // telling them their opt-out failed, when what they asked for is
    // unambiguous.
    await service.update('gp-1', { listedInDirectory: false } as never);
    expect(written()['listed_in_directory']).toBe(false);
    expect(written()['search_indexable']).toBe(false);
  });

  it('does not clobber an explicit indexing choice made alongside listing on', async () => {
    await service.update('gp-1', {
      listedInDirectory: true,
      searchIndexable: true,
    } as never);
    expect(written()['listed_in_directory']).toBe(true);
    expect(written()['search_indexable']).toBe(true);
  });

  it('writes a country, clears it on null, and leaves it alone when absent', async () => {
    await service.update('gp-1', { countryCode: 'DE' } as never);
    expect(written()['country_code']).toBe('DE');

    vi.clearAllMocks();
    fromMock.mockReturnValue(makeAwaitableChain({ data: { id: 'gp-1' }, error: null }));
    await service.update('gp-1', { countryCode: null } as never);
    expect(written()).toHaveProperty('country_code', null);

    vi.clearAllMocks();
    fromMock.mockReturnValue(makeAwaitableChain({ data: { id: 'gp-1' }, error: null }));
    await service.update('gp-1', { bio: 'hello' } as never);
    expect(written()).not.toHaveProperty('country_code');
  });
});

describe('listPublicDirectory', () => {
  const ROW = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    slug: `f-${id}`,
    display_name: `Fighter ${id}`,
    given_name: 'Jean',
    family_name: 'Dupont',
    photo_url: null,
    country_code: 'FR',
    public_visibility: {},
    clubs: { name: 'Garde Noire', slug: 'garde-noire' },
    ...extra,
  });

  function setup(opts: {
    rpc?: { data: unknown; error: unknown };
    rows?: unknown[];
    weapons?: unknown[];
  }) {
    const fromMock = vi.fn();
    const rpc = vi
      .fn()
      .mockResolvedValue(opts.rpc ?? { data: [{ id: 'a', total: 2 }], error: null });

    // The weapons are read in pages until an empty one: the first page holds them, the next is empty.
    let weaponReads = 0;
    fromMock.mockImplementation((table: string) => {
      if (table === 'fighter_weapons') {
        const data = weaponReads++ === 0 ? (opts.weapons ?? []) : [];
        return makeAwaitableChain({ data, error: null });
      }
      return makeAwaitableChain({ data: opts.rows ?? [ROW('a')], error: null });
    });

    const service = new FightersService(
      { service: { from: fromMock, rpc }, anon: {} } as never,
      {} as never,
    );
    return { service, rpc, fromMock };
  }

  beforeEach(() => vi.clearAllMocks());

  it('returns rows in the RPC ranking order, not the planner order', async () => {
    // `.in()` returns rows in whatever order the planner likes. A directory
    // sorted by relevance that arrives in table order is not sorted at all.
    const { service } = setup({
      rpc: { data: [{ id: 'c', total: 3 }, { id: 'a' }, { id: 'b' }], error: null },
      rows: [ROW('a'), ROW('b'), ROW('c')],
    });

    const { items } = await service.listPublicDirectory({} as never);
    expect(items.map((i) => i.id)).toEqual(['c', 'a', 'b']);
  });

  it('takes total from the RPC window, not from the page length', async () => {
    // The pager needs the size of the whole result set. Counting the page would
    // report 24 forever and hide every page after the first.
    const { service } = setup({ rpc: { data: [{ id: 'a', total: 137 }], error: null } });
    expect((await service.listPublicDirectory({} as never)).total).toBe(137);
  });

  it('leaves the directory predicate to the RPC and passes the filters through', async () => {
    const { service, rpc } = setup({});
    await service.listPublicDirectory({
      q: 'kuntz',
      country: 'FR',
      weapon: 'longsword',
      sort: 'club',
      dir: 'desc',
      limit: 10,
      offset: 20,
    } as never);

    expect(rpc).toHaveBeenCalledWith('search_public_fighters', {
      p_query: 'kuntz',
      p_country: 'FR',
      p_weapon: 'longsword',
      p_sort: 'club',
      p_dir: 'desc',
      p_limit: 10,
      p_offset: 20,
      p_threshold: 0.2,
      p_indexable_only: false,
    });
  });

  it('narrows to indexable fighters only when asked', async () => {
    // The sitemap's filter. Which fighters may be indexed is decided beside
    // the listing rule, in the RPC -- a sitemap that filtered for itself
    // would be a place for somebody's opt-out to not apply.
    const { service, rpc } = setup({});
    await service.listPublicDirectory({ indexable: true } as never);
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_indexable_only: true });
  });

  it('clamps an over-large limit rather than trusting the caller', async () => {
    const { service, rpc } = setup({});
    await service.listPublicDirectory({ limit: 5000 } as never);
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_limit: 50 });
  });

  it('fails when the search failed, so the page never says that nobody is listed', async () => {
    const { service } = setup({ rpc: { data: null, error: { message: 'timeout' } } });
    await expect(service.listPublicDirectory({} as never)).rejects.toThrow(
      'the read of search_public_fighters',
    );
  });

  it('still honours a fighter who hid their nationality', async () => {
    // The visibility map is not superseded by directory listing: someone who
    // hid a field hid it here too, not only on their profile page.
    const { service } = setup({
      rows: [ROW('a', { public_visibility: { nationality: false } })],
    });
    const { items } = await service.listPublicDirectory({} as never);
    expect(items[0]?.countryCode).toBeNull();
  });

  it('builds each row field by field, so no column can ride along', async () => {
    const { service } = setup({
      rows: [ROW('a', { email: 'jean@example.com', claimed_by_user_id: 'user-1' })],
    });
    const { items } = await service.listPublicDirectory({} as never);
    expect(Object.keys(items[0] ?? {}).sort()).toEqual([
      'clubName',
      'clubSlug',
      'countryCode',
      'displayName',
      'familyName',
      'givenName',
      'id',
      'photoUrl',
      'slug',
      'weapons',
    ]);
  });

  it('hydrates weapons in ONE query for the whole page', async () => {
    // getFighterWeaponLinks is the per-fighter equivalent; using it here would
    // be 25 round trips for a 24-row page.
    const { service, fromMock } = setup({
      rpc: { data: [{ id: 'a', total: 2 }, { id: 'b' }], error: null },
      rows: [ROW('a'), ROW('b')],
      weapons: [
        {
          global_person_id: 'a',
          favorite: true,
          sort_order: 0,
          weapon_catalog: { name: 'Longsword' },
        },
        {
          global_person_id: 'a',
          favorite: false,
          sort_order: 1,
          weapon_catalog: { name: 'Rapier' },
        },
        { global_person_id: 'b', favorite: true, sort_order: 0, weapon_catalog: { name: 'Sabre' } },
      ],
    });

    const { items } = await service.listPublicDirectory({} as never);
    expect(items[0]?.weapons).toEqual(['Longsword', 'Rapier']);
    expect(items[1]?.weapons).toEqual(['Sabre']);

    const weaponQueries = fromMock.mock.calls.filter((c) => c[0] === 'fighter_weapons');
    // One page of weapons for the whole directory page, then the empty page that ends the read.
    expect(weaponQueries).toHaveLength(2);
  });
});

describe('list() club filter', () => {
  let service: FightersService;

  function selectedColumns(): string {
    const chain = fromMock.mock.results[0]?.value as { select: { mock: { calls: unknown[][] } } };
    return String(chain.select.mock.calls[0]?.[0] ?? '');
  }

  beforeEach(() => {
    vi.clearAllMocks();
    fromMock.mockReturnValue(makeAwaitableChain({ data: [], error: null }));
    service = new FightersService(mockSupabase as never, {} as never);
  });

  it('inner-joins the club so the filter reaches the PARENT row', async () => {
    // The whole defect. `.eq('clubs.slug', …)` on a plain embed filters the
    // EMBEDDED resource: every fighter still comes back, just with clubs:null
    // on the ones that did not match. `?club=x` returned the entire table and
    // the filter did nothing at all. A fighter from another club can only be
    // absent if the join is inner.
    await service.list({ club: 'garde-noire' } as never, { everyProfile: true });
    expect(selectedColumns()).toContain('clubs!inner(');
  });

  it('does NOT inner-join when no club filter is present', async () => {
    // `!inner` is an inner join. Unconditionally, it would drop every fighter
    // with no club -- most of an early roster -- from the unfiltered list.
    await service.list({} as never, { everyProfile: true });
    expect(selectedColumns()).toContain('clubs(');
    expect(selectedColumns()).not.toContain('clubs!inner(');
  });

  it('filters on the club slug', async () => {
    const chain = makeAwaitableChain({ data: [], error: null });
    fromMock.mockReturnValue(chain);
    await service.list({ club: 'garde-noire' } as never, { everyProfile: true });
    expect(chain.eq).toHaveBeenCalledWith('clubs.slug', 'garde-noire');
  });

  it('skips the fuzzy branch when a club filter is present', async () => {
    // Fuzzy ranking happens in an RPC that knows nothing about clubs, so
    // combining the two would silently drop the club filter.
    const rpc = vi.fn().mockResolvedValue({ data: [{ id: 'gp-1' }], error: null });
    const local = new FightersService(
      { service: { from: fromMock, rpc }, anon: {} } as never,
      {} as never,
    );
    await local.list({ q: 'dupont', club: 'garde-noire' } as never, { everyProfile: true });
    expect(rpc).not.toHaveBeenCalled();
    expect(selectedColumns()).toContain('clubs!inner(');
  });
});

describe('listGlobalPersons projection', () => {
  let service: FightersService;

  /** The column list handed to PostgREST for the one global_persons query. */
  function selectedColumns(): string {
    const chain = fromMock.mock.results[0]?.value as { select: { mock: { calls: unknown[][] } } };
    return String(chain.select.mock.calls[0]?.[0] ?? '');
  }

  beforeEach(() => {
    vi.clearAllMocks();
    fromMock.mockReturnValue(makeChain({ data: [], error: null }));
    service = new FightersService(mockSupabase as never, {} as never);
  });

  it('never selects contact PII for a caller who is not platform staff', async () => {
    await service.listGlobalPersons({} as never);

    const columns = selectedColumns();
    expect(columns).not.toContain('email');
    expect(columns).not.toContain('date_of_birth');
  });

  it('never selects claimed_by_user_id or the visibility map for ANY caller', async () => {
    // These two are stripped by sanitizePublicFighter on the public path, but
    // this endpoint does not run that projection — before the allow-list they
    // shipped on every row. Neither tier may reintroduce them.
    for (const opts of [{}, { includeContactPii: true }]) {
      vi.clearAllMocks();
      fromMock.mockReturnValue(makeChain({ data: [], error: null }));
      await service.listGlobalPersons({} as never, opts);

      const columns = selectedColumns();
      expect(columns).not.toContain('claimed_by_user_id');
      expect(columns).not.toContain('public_visibility');
    }
  });

  it('adds contact PII only for platform staff', async () => {
    await service.listGlobalPersons({} as never, { includeContactPii: true });

    const columns = selectedColumns();
    expect(columns).toContain('email');
    expect(columns).toContain('date_of_birth');
  });

  it('is an allow-list, so a column added to global_persons is not published by default', async () => {
    // The falsification for the whole change: `select('*')` would satisfy every
    // "contains" assertion above while still shipping the entire row. Naming a
    // star here is the one thing that must never come back.
    await service.listGlobalPersons({} as never);
    expect(selectedColumns()).not.toContain('*');
  });

  it('still selects what the organiser pickers read', async () => {
    await service.listGlobalPersons({} as never);

    const columns = selectedColumns();
    // mapGlobalPersonSuggestion + the referee and workshop pickers.
    for (const column of ['id', 'display_name', 'given_name', 'family_name', 'hema_ratings_id']) {
      expect(columns).toContain(column);
    }
    expect(columns).toContain('clubs(');
  });
});

// Anna led one Match and assessed another; two protests were made on the first, one (voided) on
// it as well, and one on the second. Her own page counts two, on the Match she led. Her public page
// reads no protest and says nothing of one (ruling 850).
describe("a referee's protests faced", () => {
  const SPRING = {
    id: 'e-spring',
    name: 'Spring Open',
    event_kind: 'standard',
    status: 'published',
  };
  const duty = (matchId: string, personId: string, role: string) => ({
    // The read by the bouts' ids is paged by its own id.
    id: `ra-${matchId}-${personId}`,
    match_id: matchId,
    person_id: personId,
    role,
    scope_type: 'match',
    pool_id: null,
    lice_id: null,
  });
  const planned = (matchId: string) => ({
    // The Match she led was planned first; its id comes last in the read's order.
    scheduled_at: matchId === 'm-led' ? '2026-04-01T10:00:00+00:00' : '2026-04-01T10:20:00+00:00',
    match_number_label: null,
    pool_id: null,
    lice_id: null,
    pools: null,
    bracket_slots: null,
    phases: {
      type: 'pool',
      config_json: null,
      tournaments: {
        id: 't-ls',
        name: 'Longsword',
        weapon: 'longsword',
        scoring_config_json: null,
        status: 'published',
        events: SPRING,
      },
    },
  });
  const tables = (): Record<string, TableSeed> => ({
    global_persons: {
      rows: [
        { id: 'gp-anna', slug: 'anna', made_outside_roster: true },
        { id: 'gp-lead', given_name: 'Lea', family_name: 'Lead' },
      ],
    },
    referee_assignments: {
      rows: [
        duty('m-led', 'gp-anna', 'arbitre_declarant'),
        duty('m-assessed', 'gp-anna', 'arbitre_assesseur'),
        duty('m-assessed', 'gp-lead', 'arbitre_declarant'),
      ] as never,
    },
    matches: {
      rows: ['m-led', 'm-assessed'].map((id) => ({
        id,
        status: 'completed',
        ...planned(id),
        duration_active_ms: 60_000,
        match_events: [],
        red_registration_id: null,
        blue_registration_id: null,
        red_score: 0,
        blue_score: 0,
        winner_registration_id: null,
        // Each bout's copy of its rules, of one round: its history line prints its scores.
        match_rules: { ruleset_config: {} },
      })),
    },
    match_penalties: { rows: [{ id: 'mp-1', match_id: 'm-led', card: 'yellow', voided: false }] },
    match_protests: {
      rows: [
        { id: 'pr-1', match_id: 'm-led', voided: false },
        { id: 'pr-2', match_id: 'm-led', voided: false },
        { id: 'pr-3', match_id: 'm-led', voided: true },
        { id: 'pr-4', match_id: 'm-assessed', voided: false },
      ],
    },
    referee_skills: { rows: [] },
  });

  it('reads no protest on the public page and says nothing of one', async () => {
    const db = seededSupabase(tables());
    const stats = await new FightersService(db as never, {} as never).getRefereeStatsBySlug('anna');
    expect(queriedTables(db.from)).not.toContain('match_protests');
    expect(JSON.stringify(stats)).not.toMatch(/protest/i);
    expect(stats.cards).toEqual({ yellow: 1, red: 0, black: 0 });
  });

  it('counts them per Match in her own history, on the Match she led', async () => {
    const db = seededSupabase(tables());
    const service = new FightersService(db as never, {} as never);
    vi.spyOn(
      service as unknown as { resolveMyGlobalPersonId: () => Promise<string> },
      'resolveMyGlobalPersonId',
    ).mockResolvedValue('gp-anna');
    const stats = await service.getMyRefereeStats('user-anna');
    // Her bouts are read page after page by their id (the assessed bout first); the
    // history lists them as planned (`dutiesInPlannedOrder`), and the screen keeps that order.
    expect(stats.history?.map((entry) => [entry.matchId, entry.protests])).toEqual([
      ['m-led', 2],
      ['m-assessed', 0],
    ]);
    // The planned time and the bout's code, read for that order (the double ignores the select).
    const read = selectsFor(db.from, 'matches').slice(0, 2);
    expect(read).toEqual(
      Array(2).fill(
        'id, scheduled_at, match_number_label, pool_id, lice_id, pools(sort_order), bracket_slots(round), phases(type, round, config_json, tournaments(id, name, weapon, scoring_config_json, status, events(id, name, event_kind, status)))',
      ),
    );
    expect(stats).not.toHaveProperty('protestsFaced');
    expect(stats.cards).toEqual({ yellow: 1, red: 0, black: 0 });
    // Page 1, then the empty page 2 after the last id.
    expect(selectsFor(db.from, 'match_protests')).toEqual(Array(2).fill('id, match_id, voided'));
    expect(filtersFor(db.from, 'match_protests', 'in')).toEqual(
      Array(2).fill(['match_id', ['m-led', 'm-assessed']]),
    );
  });

  // Best-effort, so her page still loads; the failure leaves a trace in the log.
  it('counts none on a failed read, and says so in the log', async () => {
    const db = seededSupabase({
      ...tables(),
      match_protests: { data: null, error: { message: 'protest read refused' } },
    });
    const service = new FightersService(db as never, {} as never);
    vi.spyOn(
      service as unknown as { resolveMyGlobalPersonId: () => Promise<string> },
      'resolveMyGlobalPersonId',
    ).mockResolvedValue('gp-anna');
    const warn = vi.spyOn(logOf(service), 'warn').mockImplementation(() => undefined);
    const stats = await service.getMyRefereeStats('user-anna');
    expect(stats.history?.map((entry) => entry.protests)).toEqual([0, 0]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('protest read refused');
  });
});

// A fighter's own dashboard counts the protests she made (ruling 846: private, like the cards she
// received). The public career reads none.
describe("a fighter's protests made", () => {
  const registration = {
    id: 'reg-ls',
    tournament_id: 't-ls',
    status: 'confirmed',
    persons: { global_person_id: 'gp-anna' },
    tournaments: {
      id: 't-ls',
      name: 'Longsword',
      slug: 'longsword',
      status: 'published',
      weapon: 'Longsword',
      events: {
        id: 'e-spring',
        name: 'Spring Open',
        slug: 'spring',
        status: 'published',
        start_date: '2026-03-01',
        end_date: null,
        event_kind: 'standard',
      },
    },
  };
  const tables = (): Record<string, TableSeed> => ({
    registrations: { data: [registration], error: null },
    matches: { data: [], error: null },
    league_rankings: { data: [], error: null },
    match_penalties: { data: [], error: null },
    match_protests: {
      data: [
        { registration_id: 'reg-ls', voided: false },
        { registration_id: 'reg-ls', voided: false },
      ],
      error: null,
    },
  });

  it('reads her unvoided protests and places each in its Event and weapon', async () => {
    const db = seededSupabase(tables());
    const career = await new FightersService(db as never, {} as never).getCareerForFighter(
      'gp-anna',
      {},
      { includePenalties: true },
    );
    const spring = {
      eventKey: 'e-spring',
      eventId: 'e-spring',
      eventName: 'Spring Open',
      weapon: 'Longsword',
    };
    expect(career.protests).toEqual([spring, spring]);
    expect(selectsFor(db.from, 'match_protests')).toEqual(['registration_id, voided']);
    expect(filtersFor(db.from, 'match_protests', 'in')).toEqual([['registration_id', ['reg-ls']]]);
    expect(filtersFor(db.from, 'match_protests', 'eq')).toEqual([['voided', false]]);
  });

  // The recent form runs by the clock, not by the plan: without `started_at` in the read, a bout
  // fought last and planned first reads as an old one. The double ignores the select, so it is pinned.
  it('reads when each bout was started, and gives the last one fought first', async () => {
    const bout = (id: string, started_at: string, scheduled_at: string, won: boolean) => ({
      ...{ id, started_at, scheduled_at, created_at: '2026-02-20T09:00:00Z', status: 'completed' },
      ...{ red_registration_id: 'reg-ls', blue_registration_id: 'reg-other' },
      ...{ winner_registration_id: won ? 'reg-ls' : 'reg-other', end_reason: null },
      ...{ red_score: 0, blue_score: 0, match_number_label: null },
      phases: { tournament_id: 't-ls' },
    });
    const db = seededSupabase({
      ...tables(),
      exchanges: { data: [], error: null },
      matches: {
        data: [
          bout('m-first', '2026-03-01T09:30:00Z', '2026-03-01T12:00:00Z', true),
          bout('m-last', '2026-03-01T13:00:00Z', '2026-03-01T09:00:00Z', false),
        ],
        error: null,
      },
    });
    const career = await new FightersService(db as never, {} as never).getCareerForFighter(
      'gp-anna',
    );
    expect(career.recentForm.map((form) => [form.matchId, form.date])).toEqual([
      ['m-last', '2026-03-01T13:00:00Z'],
      ['m-first', '2026-03-01T09:30:00Z'],
    ]);
    expect(career.currentStreak).toEqual({ kind: 'loss', count: 1 });
    expect(selectsFor(db.from, 'matches')).toEqual([
      'id, phase_id, status, red_registration_id, blue_registration_id, winner_registration_id, end_reason, red_score, blue_score, started_at, scheduled_at, created_at, match_number_label, phases(tournament_id)',
    ]);
  });

  it('reads none for the public career', async () => {
    const db = seededSupabase(tables());
    const career = await new FightersService(db as never, {} as never).getCareerForFighter(
      'gp-anna',
      {},
    );
    expect(queriedTables(db.from)).not.toContain('match_protests');
    expect(career).not.toHaveProperty('protests');
  });

  // Best-effort, so the dashboard still loads; the failure leaves a trace in the log.
  it('answers none on a failed read, and says so in the log', async () => {
    const db = seededSupabase({
      ...tables(),
      match_protests: { data: null, error: { message: 'protest read refused' } },
    });
    const service = new FightersService(db as never, {} as never);
    const warn = vi.spyOn(logOf(service), 'warn').mockImplementation(() => undefined);
    const career = await service.getCareerForFighter('gp-anna', {}, { includePenalties: true });
    expect(career.protests).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('protest read refused');
  });
});

/** The service's own logger, to watch a best-effort read leave its trace. */
function logOf(service: FightersService): { warn: (message: string) => void } {
  return (service as unknown as { logger: { warn: (message: string) => void } }).logger;
}

// NOTE: tournament-placement decided-ness tests moved to
// `../tournament-placement/tournament-placement.service.test.ts` when the
// placement logic was extracted into the shared TournamentPlacementService.
