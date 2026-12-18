/**
 * Who may read and change a Tournament's teams: the Registrations' two bars. Reading needs
 * membership of the Event's organisation at any role; changing needs `editor`. Both are checked on
 * the Tournament of the URL, read from its row (the service then holds each team id to that
 * Tournament: `teams.service.test.ts`).
 *
 * Driven through the controller and the real org-role check over seeded tables. The service is a
 * stub, so "refused" means "never reached".
 */
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { BLOCK_ON_COMPLETED_EVENT_KEY } from '../../common/event-readonly/block-on-completed.decorator';
import { NO_UPLOAD } from '../../common/read-upload';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import {
  CreateTeamDto,
  type DrawTeamsDto,
  ReplaceTeamMembersDto,
  SetTeamOutDto,
  UpdateTeamDto,
  type AcceptTeamRulesDto,
} from './dto/teams.dto';
import { TeamsController } from './teams.controller';

const EVENT_A = '11111111-1111-4111-8111-111111111111';
const EVENT_B = '22222222-2222-4222-8222-222222222222';
const TOURNAMENT_A = '55555555-5555-4555-8555-555555555555';
const TOURNAMENT_B = '66666666-6666-4666-8666-666666666666';
const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

let db: ReturnType<typeof mockSupabase>;
let teams: Record<string, Mock>;
let controller: TeamsController;

beforeEach(() => {
  db = mockSupabase({
    events: {
      rows: [
        { id: EVENT_B, organization_id: 'org-b' },
        { id: EVENT_A, organization_id: 'org-a' },
      ],
    },
    tournaments: {
      rows: [
        { id: TOURNAMENT_B, event_id: EVENT_B },
        { id: TOURNAMENT_A, event_id: EVENT_A },
      ],
    },
    organization_members: {
      rows: [
        { organization_id: 'org-b', user_id: 'u-editor-b', role: 'editor' },
        { organization_id: 'org-a', user_id: 'u-editor-a', role: 'editor' },
        // Owner elsewhere, read-only here.
        { organization_id: 'org-b', user_id: 'u-reader-a', role: 'owner' },
        { organization_id: 'org-a', user_id: 'u-reader-a', role: 'read_only' },
        // Platform staff, read-only in the club.
        { organization_id: 'org-a', user_id: 'u-staff-a', role: 'read_only' },
      ],
    },
    // Seeded so a read of it is recorded with its projection (an unseeded table throws).
    platform_roles: { rows: [{ user_id: 'u-staff-a', role: 'platform_viewer' }] },
  });
  teams = {
    list: vi.fn(async () => []),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    replaceMembers: vi.fn(async () => ({})),
    remove: vi.fn(async () => undefined),
    uploadLogo: vi.fn(async () => ({ url: 'u' })),
    // `TeamCompositionService.accept` and `.refreshRatings`: the same record stands in for both
    // services.
    accept: vi.fn(async () => ({})),
    refreshRatings: vi.fn(async () => ({ members: 0, acceptedMoved: [] })),
    // `TeamStatusService.setOut`, on the same record.
    setOut: vi.fn(async () => ({ outStatus: 'withdrawn', forfeited: 0, broughtBack: 0 })),
    // `TeamDrawService.drawCandidates` and `.draw` (slice 5), on the same record.
    drawCandidates: vi.fn(async () => ({ size: 3, weapon: null, ratingsRead: false, people: [] })),
    draw: vi.fn(async () => ({ teamIds: [], leftOver: [] })),
  };
  // The token IS the user id here; no token at all is the anonymous caller.
  const supabase = {
    service: db.service,
    getAuthUser: vi.fn(async (token: string) => ({ id: token })),
  };
  controller = new TeamsController(
    teams as never,
    supabase as never,
    new OrganizationsService(db as never),
    teams as never,
    teams as never,
    teams as never,
  );
});

/** A request from `userId`; none = no token. It carries no file. */
function req(userId?: string) {
  return {
    headers: userId ? { authorization: `Bearer ${userId}` } : {},
    cookies: {},
    file: async () => undefined,
  } as never;
}

const CREATE = { name: 'Lyon Blades' } as CreateTeamDto;
const SAVE = { name: 'Lyon Blades II' } as UpdateTeamDto;
const MEMBERS = {
  size: 4,
  seats: [],
  reserves: [],
  captainPersonId: null,
} as ReplaceTeamMembersDto;
const ACCEPT = { kinds: ['team_rating_total'] } as AcceptTeamRulesDto;
const OUT = { outStatus: 'withdrawn', expected: null } as SetTeamOutDto;
const DRAW = { personIds: [LYON], mode: 'order', locale: 'en' } as DrawTeamsDto;

interface Route {
  name: string;
  bar: 'read' | 'change';
  call: (r: never, tournament?: string) => Promise<unknown>;
  handed: unknown[];
}

const ROUTES: Route[] = [
  {
    name: 'list',
    bar: 'read',
    call: (r, t = TOURNAMENT_A) => controller.list(t, r),
    // With the reader's contact question (C12): `the contact question` below.
    handed: [TOURNAMENT_A, expect.any(Function)],
  },
  {
    name: 'create',
    bar: 'change',
    call: (r, t = TOURNAMENT_A) => controller.create(t, CREATE, r),
    handed: [TOURNAMENT_A, CREATE],
  },
  {
    name: 'update',
    bar: 'change',
    call: (r, t = TOURNAMENT_A) => controller.update(t, LYON, SAVE, r),
    handed: [TOURNAMENT_A, LYON, SAVE],
  },
  {
    name: 'replaceMembers',
    bar: 'change',
    call: (r, t = TOURNAMENT_A) => controller.replaceMembers(t, LYON, MEMBERS, r),
    // The editor's own id: an acceptance the save carries is stored as hers.
    handed: [TOURNAMENT_A, LYON, MEMBERS, 'u-editor-a'],
  },
  {
    name: 'accept',
    bar: 'change',
    call: (r, t = TOURNAMENT_A) => controller.accept(t, LYON, ACCEPT, r),
    // The editor's own id: the acceptance is stored as hers.
    handed: [TOURNAMENT_A, LYON, ['team_rating_total'], 'u-editor-a'],
  },
  {
    // "Refresh ratings": a read-only member is refused here, so no snapshot is read and nothing
    // is written (the service is never reached).
    name: 'refreshRatings',
    bar: 'change',
    call: (r, t = TOURNAMENT_A) => controller.refreshRatings(t, r),
    handed: [TOURNAMENT_A],
  },
  {
    // "Take out" (slice 8): a reader below `editor` is refused, the service never reached.
    name: 'setOut',
    bar: 'change',
    call: (r, t = TOURNAMENT_A) => controller.setOut(t, LYON, OUT, r),
    // The editor's own id: the status forfeits and the audit line name her.
    handed: [TOURNAMENT_A, LYON, OUT, 'u-editor-a'],
  },
  {
    // Team draw's list (slice 5): any member of the club reads it.
    name: 'drawCandidates',
    bar: 'read',
    call: (r, t = TOURNAMENT_A) => controller.drawCandidates(t, { weapon: 'Longsword' }, r),
    handed: [TOURNAMENT_A, 'Longsword'],
  },
  {
    // "Draw teams" (slice 5): the editor's own id goes on the audit line.
    name: 'draw',
    bar: 'change',
    call: (r, t = TOURNAMENT_A) => controller.draw(t, DRAW, r),
    handed: [TOURNAMENT_A, DRAW, 'u-editor-a'],
  },
  {
    name: 'remove',
    bar: 'change',
    call: (r, t = TOURNAMENT_A) => controller.remove(t, LYON, r),
    handed: [TOURNAMENT_A, LYON],
  },
  {
    name: 'uploadLogo',
    bar: 'change',
    call: (r, t = TOURNAMENT_A) => controller.uploadLogo(t, LYON, r),
    handed: [TOURNAMENT_A, LYON, NO_UPLOAD],
  },
];
const READS = ROUTES.filter((route) => route.bar === 'read');
const CHANGES = ROUTES.filter((route) => route.bar === 'change');
const reached = (route: Route) => teams[route.name]!;

describe('TeamsController authorization', () => {
  it('covers every handler of the controller', () => {
    const handlers = Object.getOwnPropertyNames(TeamsController.prototype).filter(
      (name) => !['constructor', 'authz', 'assertEditor'].includes(name),
    );
    expect(handlers.sort()).toEqual(ROUTES.map((route) => route.name).sort());
  });

  it.each(ROUTES)('$name refuses a caller with no token, before any read', async (route) => {
    await expect(route.call(req())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(reached(route)).not.toHaveBeenCalled();
    expect(queriedTables(db.from)).toEqual([]);
  });

  it.each(ROUTES)('$name refuses a signed-in account outside the organisation', async (route) => {
    await expect(route.call(req('u-stranger'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(reached(route)).not.toHaveBeenCalled();
  });

  it.each(READS)('$name lets any member of the organisation read', async (route) => {
    await route.call(req('u-reader-a'));
    expect(reached(route)).toHaveBeenCalledWith(...route.handed);
  });

  it.each(CHANGES)('$name refuses a read-only member', async (route) => {
    await expect(route.call(req('u-reader-a'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(reached(route)).not.toHaveBeenCalled();
  });

  it.each(ROUTES)(
    '$name lets an editor of the Event through, with the ids it was sent',
    async (route) => {
      await route.call(req('u-editor-a'));
      expect(reached(route)).toHaveBeenCalledWith(...route.handed);
      expect(selectsFor(db.from, 'tournaments')).toEqual(['event_id']);
    },
  );

  it.each(ROUTES)("$name checks the Tournament's own Event", async (route) => {
    // Event B's editor, on Event A's Tournament.
    await expect(route.call(req('u-editor-b'), TOURNAMENT_A)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(reached(route)).not.toHaveBeenCalled();
  });

  it('refuses every write once the Event is completed, and leaves the read open', () => {
    const marked = (name: string) =>
      new Reflector().get<boolean>(
        BLOCK_ON_COMPLETED_EVENT_KEY,
        (TeamsController.prototype as unknown as Record<string, () => unknown>)[name]!,
      ) === true;
    // "Take out" is the Fighter's hand's rule: the service lets a super admin through (Call 84).
    const blocked = CHANGES.filter((route) => route.name !== 'setOut');
    expect(blocked.map((route) => [route.name, marked(route.name)])).toEqual(
      blocked.map((route) => [route.name, true]),
    );
    expect(marked('setOut')).toBe(false);
    expect(marked('list')).toBe(false);
  });
});

/**
 * The list hands the service the reader's contact question (slice 7b, C12, Call 56): may she read
 * a gender? The controller asks nothing itself: the service asks only for a list that holds a
 * women finding, so Lina's list of a Club-only Tournament reads no `platform_roles` (pass 2).
 */
describe('the contact question the list hands over', () => {
  async function questionOf(userId: string): Promise<() => Promise<boolean>> {
    await controller.list(TOURNAMENT_A, req(userId));
    const [, question] = teams.list!.mock.calls[0] as [string, () => Promise<boolean>];
    return question;
  }

  it('is not asked by the controller: Lina lists, and no platform_roles is read', async () => {
    await questionOf('u-reader-a');
    expect(queriedTables(db.from)).not.toContain('platform_roles');
    expect(selectsFor(db.from, 'platform_roles')).toEqual([]);
  });

  it('answers no for Lina, read-only, after reading her platform tier', async () => {
    const question = await questionOf('u-reader-a');
    expect(await question()).toBe(false);
    expect(selectsFor(db.from, 'platform_roles')).toEqual(['role']);
    expect(filtersFor(db.from, 'platform_roles', 'eq')).toEqual([['user_id', 'u-reader-a']]);
  });

  it('answers yes for an editor, from the club role alone', async () => {
    const question = await questionOf('u-editor-a');
    expect(await question()).toBe(true);
    expect(queriedTables(db.from)).not.toContain('platform_roles');
  });

  it('answers yes for platform staff whose club role is read-only: the tier is read', async () => {
    const question = await questionOf('u-staff-a');
    expect(await question()).toBe(true);
    expect(filtersFor(db.from, 'platform_roles', 'eq')).toEqual([['user_id', 'u-staff-a']]);
  });
});

describe('the team bodies', () => {
  it('take a name of 1 to 120 characters once trimmed, a size of 1 to 10, a seed of 1 or more', () => {
    const ok = (body: unknown) => CreateTeamDto.schema.safeParse(body).success;
    expect(ok({ name: 'Lyon', size: 10, seed: 1, color: 'red' })).toBe(true);
    expect(ok({ name: '   ' })).toBe(false);
    expect(ok({ name: 'x'.repeat(121) })).toBe(false);
    expect(ok({ name: 'Lyon', size: 11 })).toBe(false);
    expect(ok({ name: 'Lyon', size: 0 })).toBe(false);
    expect(ok({ name: 'Lyon', seed: 0 })).toBe(false);
    expect(ok({ name: 'Lyon', color: 'x'.repeat(33) })).toBe(false);
    // No logo on create: it comes through the upload route.
    expect(ok({ name: 'Lyon', logoUrl: 'https://x' })).toBe(false);
  });

  it('take a logo on save only as null, to remove it', () => {
    const ok = (body: unknown) => UpdateTeamDto.schema.safeParse(body).success;
    expect(ok({ logoUrl: null })).toBe(true);
    expect(ok({ logoUrl: 'https://elsewhere/logo.png' })).toBe(false);
    expect(ok({ seed: null, color: null })).toBe(true);
  });

  // The size changes with the members, through one write (slice 1c-2a, call 3).
  it('take no size on save', () => {
    expect(UpdateTeamDto.schema.safeParse({ size: 4 }).success).toBe(false);
  });

  it('take a team out with one of the two words and the status read, both required', () => {
    const ok = (body: unknown) => SetTeamOutDto.schema.safeParse(body).success;
    expect(ok({ outStatus: 'withdrawn', expected: null })).toBe(true);
    expect(ok({ outStatus: 'disqualified', expected: 'withdrawn' })).toBe(true);
    expect(ok({ outStatus: null, expected: 'withdrawn' })).toBe(true);
    expect(ok({ expected: 'withdrawn' })).toBe(false);
    expect(ok({ outStatus: 'out', expected: null })).toBe(false);
    expect(ok({ outStatus: 'withdrawn' })).toBe(false);
    expect(ok({ outStatus: 'withdrawn', expected: null, reason: 'late' })).toBe(false);
  });
});

describe('the members body', () => {
  const ANNA = '77777777-7777-4777-8777-777777777777';
  const BEN = '88888888-8888-4888-8888-888888888888';
  const body = (over: Record<string, unknown> = {}) => ({
    size: 3,
    seats: [{ position: 1, personId: ANNA }],
    reserves: [BEN],
    captainPersonId: BEN,
    ...over,
  });
  const issues = (sent: unknown) => {
    const parsed = ReplaceTeamMembersDto.schema.safeParse(sent);
    return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
  };

  it('takes seats, Reserves and a Captain among them, or no Captain', () => {
    expect(issues(body())).toEqual([]);
    expect(issues(body({ captainPersonId: null, seats: [], reserves: [] }))).toEqual([]);
  });

  it('refuses a seat number twice, a Person twice, and a Captain not named', () => {
    const twice = [
      { position: 1, personId: ANNA },
      { position: 1, personId: BEN },
    ];
    expect(issues(body({ seats: twice, reserves: [] }))).toEqual(['seats']);
    expect(issues(body({ reserves: [ANNA] }))).toEqual(['reserves', 'captainPersonId']);
    expect(issues(body({ captainPersonId: '99999999-9999-4999-8999-999999999999' }))).toEqual([
      'captainPersonId',
    ]);
  });

  it('refuses what is out of its own range, a field unknown, a field missing', () => {
    expect(issues(body({ size: 11 }))).toEqual(['size']);
    expect(issues(body({ seats: [{ position: 0, personId: ANNA }] }))).toEqual([
      'seats.0.position',
    ]);
    expect(issues(body({ reserves: ['not-a-uuid'], captainPersonId: null }))).toEqual([
      'reserves.0',
    ]);
    expect(issues(body({ logoUrl: null }))).toEqual(['']);
    expect(issues({ size: 3, seats: [], reserves: [] })).toEqual(['captainPersonId']);
  });

  // The database judges what depends on the size, so each of its refusals can fire (call 4).
  it('leaves a seat above the size, and seats with Reserves over 10, to the database', () => {
    expect(issues(body({ size: 1, seats: [{ position: 4, personId: ANNA }] }))).toEqual([]);
    const ten = Array.from({ length: 10 }, (_, i) => `${i}0000000-0000-4000-8000-000000000000`);
    expect(issues(body({ size: 10, seats: [], reserves: ten, captainPersonId: null }))).toEqual([]);
  });
});
