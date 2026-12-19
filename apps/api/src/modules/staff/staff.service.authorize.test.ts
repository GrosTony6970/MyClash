import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { roleAtLeast, type OrgRole } from '@myclash/types';
import { describe, expect, it, vi } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { problemOf } from '../../common/api-exception.filter';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { StaffService, STAFF_COOKIE_NAME } from './staff.service';
import {
  mockSupabase,
  queriedTables,
  selectsFor,
  type TableSeed,
} from '../../common/testing/supabase-chain';

/**
 * The `authorize*` family — the single choke point for every write to a bout.
 *
 * Exchanges, penalties, the clock, the match itself, forfeits: they all resolve
 * their actor through one of these six methods. Until this file they had NO
 * unit tests. Their only coverage anywhere was `tests/e2e/18-staff-pad.spec.ts`,
 * an opt-in browser spec that runs in the nightly — and which was broken from
 * 2026-08-08, so in practice the security core was unpinned entirely.
 *
 * What is asserted here is the DECISION, not its downstream effect. Whether a
 * locked match actually refuses a write belongs to `matches.service`; whether
 * the 60 s auto-lock scan runs at all is E2E-only (spec 18 owns it). These
 * methods only compute `{ userId | staffAccountId, canOverrideLocked }`, and
 * that computation is what a role or lock regression would silently change.
 *
 * Three properties are worth stating up front because they drive most cases:
 *
 *   1. **Two branches, chosen by identity.** A Supabase user takes the organizer
 *      branch; otherwise the mc_staff cookie takes the staff branch. They have
 *      different failure STATUSES (401 vs 403) and spec 18 depends on which.
 *   2. **The role gate fires first.** `authorizeMatchScoring` refuses a desk or
 *      gear account before it ever loads the match — the source comment claims
 *      that ordering, and `queriedTables` is how it gets proved.
 *   3. **Auto-lock defaults to ON.** `normalizeTournamentLockConfig` treats any
 *      non-boolean as `true`, so an unconfigured tournament must take the
 *      organizer branch in `authorizeMatchUnlock`. That default is the whole
 *      safety property: most tournaments never configure locking.
 *
 * Every table here is SEEDED rather than canned, and each one carries a decoy
 * belonging to the OTHER event. That is what makes the `.eq()` in each query
 * decide something: a canned fixture hands back the same row however the query
 * is scoped, so a lost `.eq('id', …)` reads as a passing test. These reads all
 * end in `maybeSingle`, which is nought-or-one — two surviving rows are PGRST116
 * and a null `data` — so the decoy is what makes an unscoped read ambiguous
 * rather than merely wrong.
 */

const ORG = 'org-1';
const EVENT = 'event-1';
const MATCH = 'match-1';
const LICE = 'lice-1';
const ACCOUNT = 'staff-1';

/** The neighbouring event every decoy belongs to. */
const OTHER_ORG = 'org-2';
const OTHER_EVENT = 'event-2';
const OTHER_MATCH = 'match-2';
const OTHER_LICE = 'lice-2';
const OTHER_ACCOUNT = 'staff-2';

/** `running` so `assertEventOpenFor` passes on the staff branch. */
const EVENT_ROW = {
  id: EVENT,
  organization_id: ORG,
  slug: 'fal-2026',
  name: 'FAL 2026',
  status: 'running',
  start_date: '2026-08-08',
  end_date: '2099-12-31',
};

/**
 * Last year's event, and COMPLETED — so a staff session that reads the wrong
 * event row is refused by `assertEventOpenFor` rather than quietly scoring
 * against it.
 */
const OTHER_EVENT_ROW = {
  ...EVENT_ROW,
  id: OTHER_EVENT,
  organization_id: OTHER_ORG,
  slug: 'fal-2025',
  status: 'completed',
};

/**
 * The nested shape `getMatchContext` unwraps. PostgREST returns embedded
 * to-one rows as an object OR a single-element array depending on the relation,
 * and the service handles both — `nest: 'array'` exercises the branch nothing
 * else covers.
 */
function matchRow(
  opts: {
    id?: string;
    liceId?: string | null;
    eventId?: string;
    orgId?: string;
    lockConfigJson?: unknown;
    eventStatus?: string;
    nest?: 'object' | 'array';
  } = {},
) {
  const tournament = {
    id: 'tournament-1',
    event_id: opts.eventId ?? EVENT,
    lock_config_json: opts.lockConfigJson ?? null,
    events: { organization_id: opts.orgId ?? ORG, status: opts.eventStatus ?? 'running' },
  };
  const phases =
    opts.nest === 'array' ? [{ tournaments: [tournament] }] : { tournaments: tournament };
  return { id: opts.id ?? MATCH, lice_id: opts.liceId === undefined ? LICE : opts.liceId, phases };
}

/**
 * The bout in the other event. It differs on BOTH axes the two branches read —
 * event for the staff branch, organisation for the organizer one — so losing
 * `getMatchContext`'s `.eq('id', …)` is refused whichever way the caller came in.
 */
const DECOY_MATCH = matchRow({
  id: OTHER_MATCH,
  eventId: OTHER_EVENT,
  orgId: OTHER_ORG,
  liceId: OTHER_LICE,
});

function accountRow(role: string, status = 'active', over: Record<string, unknown> = {}) {
  return {
    id: ACCOUNT,
    event_id: EVENT,
    display_name: 'Marie Dubois',
    username: 'marie',
    pin_hash: 'x',
    status,
    role,
    pin_changed_at: 'pin-1',
    ...over,
  };
}

/**
 * One decoy per axis of `getAccountForEvent`'s two-filter read: same id in
 * another event, and another id in this event. Both are `checkin` accounts, a
 * role the scoring surfaces refuse — so whichever filter is lost, the wrong row
 * comes back and the role gate names it.
 */
const ACCOUNT_DECOYS = [
  accountRow('checkin', 'active', { event_id: OTHER_EVENT }),
  accountRow('checkin', 'active', { id: OTHER_ACCOUNT }),
];

/**
 * `isLiceAssigned` answers a BOOLEAN, so a decoy only bites where the answer
 * should be "no": both rows below are assignments that exist but are not this
 * account on this piste. They are the whole seed when `assigned: false`, so a
 * lost filter turns a refusal into an admission.
 */
const ASSIGNMENT = { id: 'assignment-1', staff_account_id: ACCOUNT, lice_id: LICE };
const ASSIGNMENT_DECOYS = [
  { id: 'assignment-2', staff_account_id: OTHER_ACCOUNT, lice_id: LICE },
  { id: 'assignment-3', staff_account_id: ACCOUNT, lice_id: OTHER_LICE },
];

/**
 * `exchanges`, `match_penalties` and `match_forfeits` are one shape: a row that
 * names the match to authorise against. `'found'` seeds the wanted row behind a
 * decoy pointing at the other event's bout; `'missing'` seeds only that decoy,
 * so a lost `.eq('id', …)` authorises a bout the caller never named instead of
 * 404ing. A driver error cannot come from a seeded table, so it stays canned.
 */
type PointerSeed = 'found' | 'missing' | { error: string };

/** What supabase-js answers when the fetch itself failed (`message` is the blip's text): no code. */
const fetchFailed = (message = 'TypeError: fetch failed') => ({
  data: null,
  error: { code: '', message, details: '', hint: '' },
});

/** PostgREST's PGRST116: two rows where one is read (`maybeSingle`), a refusal. */
const TWO_ROWS = {
  code: 'PGRST116',
  message: 'JSON object requested, multiple (or no) rows returned',
  details: 'The result contains 2 rows',
  hint: null,
};

function pointerSeed(id: string, seed: PointerSeed): TableSeed {
  if (typeof seed === 'object') return fetchFailed(seed.error);
  const decoy = { id: `${id}-elsewhere`, match_id: OTHER_MATCH };
  return { rows: seed === 'found' ? [decoy, { id, match_id: MATCH }] : [decoy] };
}

const staffRequest = () =>
  ({ cookies: { [STAFF_COOKIE_NAME]: 'token' }, headers: {} }) as unknown as FastifyRequest;
const bareRequest = () => ({ cookies: {}, headers: {} }) as unknown as FastifyRequest;

interface BuildOpts {
  /** Present = organizer branch; absent = staff branch. */
  userId?: string | null;
  /** Set = the REAL read of the account runs, and `getAuthUser` answers this. */
  authUser?: { id: string } | null;
  /** The caller's role in the organisation (an editor, unless said). */
  role?: OrgRole;
  /** `null` seeds the decoy alone, so the wanted match does not exist. */
  match?: Record<string, unknown> | null;
  account?: Record<string, unknown>;
  assigned?: boolean;
  exchange?: PointerSeed;
  penalty?: PointerSeed;
  protest?: PointerSeed;
  forfeit?: PointerSeed;
  /** Tables whose read fails as a blip does (no code). */
  faults?: readonly string[];
  /** Tables whose read the database refuses: two rows where one is read (PGRST116). */
  refused?: readonly string[];
}

function build(opts: BuildOpts = {}) {
  const match = opts.match === undefined ? matchRow() : opts.match;
  const tables: Record<string, TableSeed> = {
    matches: { rows: match ? [DECOY_MATCH, match] : [DECOY_MATCH] },
    events: { rows: [OTHER_EVENT_ROW, EVENT_ROW] },
    event_staff_accounts: { rows: [...ACCOUNT_DECOYS, opts.account ?? accountRow('scoring')] },
    event_staff_lice_assignments: {
      rows: opts.assigned === false ? ASSIGNMENT_DECOYS : [...ASSIGNMENT_DECOYS, ASSIGNMENT],
    },
  };
  if (opts.exchange) tables['exchanges'] = pointerSeed('exchange-1', opts.exchange);
  if (opts.penalty) tables['match_penalties'] = pointerSeed('penalty-1', opts.penalty);
  if (opts.protest) tables['match_protests'] = pointerSeed('protest-1', opts.protest);
  if (opts.forfeit) tables['match_forfeits'] = pointerSeed('forfeit-1', opts.forfeit);
  for (const table of opts.faults ?? []) tables[table] = fetchFailed();
  for (const table of opts.refused ?? []) tables[table] = { data: null, error: TWO_ROWS };

  const getAuthUser = vi.fn().mockResolvedValue(opts.authUser ?? null);
  const supabase = { ...mockSupabase(tables), getAuthUser };
  const held: OrgRole = opts.role ?? 'editor';
  const assertOrgRole = vi.fn(async (_org: string, _user: string, min: OrgRole) => {
    if (!roleAtLeast(held, min)) throw new ForbiddenException('no role');
    return held;
  });
  const jwt = { verify: () => ({ sub: ACCOUNT, event_id: EVENT, type: 'staff', pca: 'pin-1' }) };

  const svc = new StaffService(
    supabase as never,
    { assertOrgRole } as never,
    jwt as never,
    {} as never,
  );
  if (opts.authUser === undefined) {
    vi.spyOn(
      svc as never as { getSupabaseUserId: () => Promise<string | null> },
      'getSupabaseUserId',
    ).mockResolvedValue(opts.userId === undefined ? null : opts.userId);
  }

  return { svc, assertOrgRole, getAuthUser, from: supabase.from };
}

/** What a failed membership read throws: a plain error, our words, a 503, a 400 of the database's. */
const FAULTS: Array<[string, Error]> = [
  ['a read that failed', new OwnWordsError('the read of organization_members: no code')],
  ['a service down', new ServiceUnavailableException()],
  ['a value refused', new BadRequestException({ code: 'database_refused', message: 'refused' })],
];

describe('authorizeMatchScoringWithDiscard', () => {
  it.each(FAULTS)(
    'a fault of the probe (%s) is a fault, never "only an organiser"',
    async (_, fault) => {
      const { svc } = build({ userId: 'user-1' });
      vi.spyOn(svc, 'authorizeMatchOrganizer').mockRejectedValue(fault);
      await expect(svc.authorizeMatchScoringWithDiscard(bareRequest(), MATCH)).rejects.toBe(fault);
    },
  );

  it.each([
    ['a role too low', new ForbiddenException()],
    ['a PIN session', new UnauthorizedException()],
    ['a bout gone', new NotFoundException()],
  ])('%s cannot discard, and may act all the same', async (_, refusal) => {
    const { svc } = build({ userId: 'user-1' });
    vi.spyOn(svc, 'authorizeMatchOrganizer').mockRejectedValue(refusal);
    await expect(svc.authorizeMatchScoringWithDiscard(bareRequest(), MATCH)).resolves.toMatchObject(
      { userId: 'user-1', canDiscardDependentResults: false },
    );
  });

  it('an organiser can', async () => {
    const { svc } = build({ userId: 'user-1' });
    await expect(svc.authorizeMatchScoringWithDiscard(bareRequest(), MATCH)).resolves.toMatchObject(
      { canDiscardDependentResults: true },
    );
  });
});

describe('authorizeMatchScoring', () => {
  it('gives an editor the power to override a lock', async () => {
    const { svc, assertOrgRole } = build({ userId: 'user-1' });
    await expect(svc.authorizeMatchScoring(bareRequest(), MATCH)).resolves.toEqual({
      userId: 'user-1',
      canOverrideLocked: true,
    });
    // One read: the role it answers says the override too.
    expect(assertOrgRole.mock.calls).toEqual([[ORG, 'user-1', 'scorekeeper']]);
  });

  it.each(['scorekeeper', 'referee', 'workshop_lead'] as const)(
    'lets a %s, who is not an editor, score, without the override',
    async (role) => {
      const { svc } = build({ userId: 'user-1', role });
      await expect(svc.authorizeMatchScoring(bareRequest(), MATCH)).resolves.toEqual({
        userId: 'user-1',
        canOverrideLocked: false,
      });
    },
  );

  // A blip is never "no role here", which a pad says for good: a 500 it sends again (ruling 1148).
  it.each(FAULTS)('a fault of the role check (%s) is a fault', async (_, fault) => {
    const { svc, assertOrgRole } = build({ userId: 'user-1' });
    assertOrgRole.mockRejectedValue(fault);
    await expect(svc.authorizeMatchScoring(bareRequest(), MATCH)).rejects.toBe(fault);
  });

  it('refuses an organizer without the scorekeeper role', async () => {
    const { svc } = build({ userId: 'user-1', role: 'read_only' });
    await expect(svc.authorizeMatchScoring(bareRequest(), MATCH)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('refuses a check-in account BEFORE it ever loads the match', async () => {
    // The ordering is the assertion. The source comment says a desk account is
    // refused "before the piste-assignment check it could never pass anyway";
    // nothing proved it, and a refactor that loaded the match first would leak
    // the existence of matches to an account with no business seeing them.
    const { svc, from } = build({ account: accountRow('checkin') });
    await expect(svc.authorizeMatchScoring(staffRequest(), MATCH)).rejects.toThrow(
      /role cannot use this surface/i,
    );
    expect(queriedTables(from), 'the role gate must precede getMatchContext').not.toContain(
      'matches',
    );
  });

  it('refuses a gear account the same way', async () => {
    const { svc } = build({ account: accountRow('gear') });
    await expect(svc.authorizeMatchScoring(staffRequest(), MATCH)).rejects.toThrow(
      /role cannot use this surface/i,
    );
  });

  it('refuses a tablet signed into another event', async () => {
    const { svc } = build({ match: matchRow({ eventId: 'other-event' }) });
    await expect(svc.authorizeMatchScoring(staffRequest(), MATCH)).rejects.toThrow(
      /Wrong staff event/i,
    );
  });

  it('refuses a match the organizer never put on a piste', async () => {
    const { svc } = build({ match: matchRow({ liceId: null }) });
    await expect(svc.authorizeMatchScoring(staffRequest(), MATCH)).rejects.toThrow(
      /no assigned Lice/i,
    );
  });

  it('refuses someone else’s piste', async () => {
    const { svc } = build({ assigned: false });
    await expect(svc.authorizeMatchScoring(staffRequest(), MATCH)).rejects.toThrow(
      /not assigned to this Lice/i,
    );
  });

  it('admits assigned scoring staff, and never with the override', async () => {
    const { svc } = build();
    await expect(svc.authorizeMatchScoring(staffRequest(), MATCH)).resolves.toEqual({
      staffAccountId: 'staff-1',
      canOverrideLocked: false,
    });
  });

  it('reads an embedded row that arrives as an array', async () => {
    const { svc } = build({ match: matchRow({ nest: 'array' }) });
    await expect(svc.authorizeMatchScoring(staffRequest(), MATCH)).resolves.toMatchObject({
      staffAccountId: 'staff-1',
    });
  });

  it('refuses everyone once the event is completed', async () => {
    const { svc } = build({ userId: 'user-1', match: matchRow({ eventStatus: 'completed' }) });
    await expect(svc.authorizeMatchScoring(bareRequest(), MATCH)).rejects.toThrow(
      /not open for staff scoring/i,
    );
  });

  // A clock press with no id, on an archived Event: the pad says the code in the reader's
  // language. With no code, the referee read the server's English sentence.
  it.each<string>(['completed', 'archived'])(
    'refuses with the code the pad says, for a bout of a %s Event',
    async (status) => {
      const { svc } = build({ userId: 'user-1', match: matchRow({ eventStatus: status }) });
      const refused = await svc.authorizeMatchScoring(bareRequest(), MATCH).catch((e) => e);
      expect(refused).toBeInstanceOf(ForbiddenException);
      expect((refused as ForbiddenException).getResponse()).toMatchObject({
        code: 'event_results_frozen',
      });
    },
  );

  it('answers 401, not 403, when there is no identity at all', async () => {
    const { svc } = build();
    await expect(svc.authorizeMatchScoring(bareRequest(), MATCH)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('404s a match that does not exist', async () => {
    const { svc } = build({ userId: 'user-1', match: null });
    await expect(svc.authorizeMatchScoring(bareRequest(), MATCH)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  // A pad holds a line-up by this code (the 2a plan, call 14): any other 404 is no verdict.
  it.each([
    ['an account', 'user-1', bareRequest],
    ['a PIN session', null, staffRequest],
  ])('names a bout that is not there to %s at a queue’s door', async (_, userId, request) => {
    const { svc } = build({ userId, match: null });
    const refused = await svc
      .authorizeMatchScoring(request(), MATCH, 'leave-to-handler')
      .catch((e) => e);
    expect(problemOf(refused)).toEqual({
      statusCode: 404,
      code: 'match_not_found',
      message: 'Match not found',
    });
  });
});

describe('authorizeMatchOrganizer', () => {
  it('demands EDITOR specifically', async () => {
    // Asserted on the literal string: downgrading this to `scorekeeper` would
    // hand piste staff the organizer-only powers routed through here.
    const { svc, assertOrgRole } = build({ userId: 'user-1' });
    await expect(svc.authorizeMatchOrganizer(bareRequest(), MATCH)).resolves.toEqual({
      userId: 'user-1',
      canOverrideLocked: true,
      // The ONLY place this is granted. It is not `canOverrideLocked` under
      // another name: that one means "may edit past the lock" and reaches a pad
      // staff token when auto-lock is off, which is the wrong authority for
      // throwing away a bout somebody else fought.
      canDiscardDependentResults: true,
    });
    expect(assertOrgRole).toHaveBeenCalledWith(ORG, 'user-1', 'editor');
  });

  it('answers 401 for a staff cookie — there is no staff branch here', async () => {
    const { svc } = build();
    await expect(svc.authorizeMatchOrganizer(staffRequest(), MATCH)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    // The status matters, not just the refusal: spec 18 asserts 401 on the
    // staff unlock attempt, and a 403 there would read as a role problem.
    await expect(svc.authorizeMatchOrganizer(staffRequest(), MATCH)).rejects.toThrow(
      /Organizer session required/i,
    );
  });

  it('refuses a non-editor organizer', async () => {
    const { svc } = build({ userId: 'user-1', role: 'scorekeeper' });
    await expect(svc.authorizeMatchOrganizer(bareRequest(), MATCH)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

/**
 * Ruling 342: the pad sends a tap answered 401 to its sign-in screen. These
 * doors answer 401 to a tablet whose PIN session is alive too (it holds no
 * account), and that scorekeeper must not be sent away: the code tells the two
 * apart. Still a 401: an account whose login ran out is renewed on one.
 */
describe('an organiser’s door asked with no account (ruling 342)', () => {
  type Door = (svc: StaffService, req: FastifyRequest) => Promise<unknown>;
  const DOORS: Array<[string, Door]> = [
    ['the organiser check', (svc, req) => svc.authorizeMatchOrganizer(req, MATCH)],
    ['a read of the bout’s record', (svc, req) => svc.authorizeMatchRecordRead(req, MATCH)],
    ['an unlock with auto-lock on', (svc, req) => svc.authorizeMatchUnlock(req, MATCH)],
    ['a forfeit taken back', (svc, req) => svc.authorizeForfeitOrganizer(req, 'forfeit-1')],
  ];
  /** As the guard leaves a request whose PIN cookie verified. */
  const livePinRequest = () =>
    ({
      ...staffRequest(),
      staffSession: { staffId: ACCOUNT, eventId: EVENT, pca: 'pin-1' },
    }) as FastifyRequest;
  const refusalOf = (asked: Promise<unknown>) =>
    asked.then(
      () => {
        throw new Error('the door let the caller in');
      },
      (refusal: unknown) => refusal as UnauthorizedException,
    );

  it.each(DOORS)('%s: a live PIN session is told so by a code', async (_door, ask) => {
    const refusal = await refusalOf(ask(build({ forfeit: 'found' }).svc, livePinRequest()));

    expect(refusal).toBeInstanceOf(UnauthorizedException);
    expect(refusal.getResponse()).toEqual({
      message: 'Organizer session required',
      code: 'organizer_session_required',
    });
  });

  it.each(DOORS)('%s: nobody signed in gets the 401 with no code', async (_door, ask) => {
    // A PIN cookie the guard did not verify (expired, forged) is nobody too.
    for (const request of [bareRequest(), staffRequest()]) {
      const refusal = await refusalOf(ask(build({ forfeit: 'found' }).svc, request));

      expect(refusal).toBeInstanceOf(UnauthorizedException);
      expect(refusal.message).toBe('Organizer session required');
      expect(refusal.getResponse()).not.toHaveProperty('code');
    }
  });
});

/**
 * The account is read through `SupabaseService.getAuthUser`, which checks the
 * token here when the auth server does not answer. Asked of the auth server
 * alone, a signed-in organiser read as nobody for as long as it was silent, and
 * the pad sends a tap answered that way to its sign-in screen (ruling 342).
 * This double has no `anon` client: a read that goes around `getAuthUser` throws.
 */
describe('who the account is', () => {
  const withLogin = (headers: Record<string, string>, cookies: Record<string, string>) =>
    ({ headers, cookies }) as unknown as FastifyRequest;

  it.each<[string, FastifyRequest]>([
    ['the login cookie', withLogin({}, { 'sb-access-token': 'login-token' })],
    ['a bearer header', withLogin({ authorization: 'Bearer login-token' }, {})],
  ])('is asked of the read that survives a silent auth server (%s)', async (_from, request) => {
    const { svc, getAuthUser } = build({ authUser: { id: 'user-1' } });

    await expect(svc.authorizeMatchOrganizer(request, MATCH)).resolves.toMatchObject({
      userId: 'user-1',
    });
    expect(getAuthUser).toHaveBeenCalledWith('login-token');
  });

  it('is nobody for a token that read refuses', async () => {
    const { svc } = build({ authUser: null });
    const request = withLogin({}, { 'sb-access-token': 'dead-token' });

    await expect(svc.authorizeMatchOrganizer(request, MATCH)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('is not asked at all with no token', async () => {
    const { svc, getAuthUser } = build({ authUser: { id: 'user-1' } });

    await expect(svc.authorizeMatchOrganizer(bareRequest(), MATCH)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(getAuthUser).not.toHaveBeenCalled();
  });
});

describe('authorizeMatchUnlock', () => {
  // The fork. `normalizeTournamentLockConfig` defaults `autoLockEnabled` to
  // TRUE for anything that is not a boolean, so every unconfigured tournament
  // must land on the organizer branch. A regression to the scoring branch would
  // let piste staff reopen locked matches across most of the platform.
  it.each([
    ['null', null],
    ['an empty object', {}],
    ['the STRING "false"', { autoLockEnabled: 'false' }],
    ['a nonsense value', { autoLockEnabled: 1 }],
  ])('treats %s as auto-lock ON and demands an organizer', async (_label, lockConfigJson) => {
    const { svc } = build({ match: matchRow({ lockConfigJson }) });
    await expect(svc.authorizeMatchUnlock(staffRequest(), MATCH)).rejects.toThrow(
      /Organizer session required/i,
    );
  });

  it('with auto-lock ON, an editor may reopen', async () => {
    const { svc, assertOrgRole } = build({
      userId: 'user-1',
      match: matchRow({ lockConfigJson: { autoLockEnabled: true } }),
    });
    await expect(svc.authorizeMatchUnlock(bareRequest(), MATCH)).resolves.toEqual({
      userId: 'user-1',
      canOverrideLocked: true,
      canDiscardDependentResults: true,
    });
    expect(assertOrgRole).toHaveBeenCalledWith(ORG, 'user-1', 'editor');
  });

  /**
   * The lock override is NOT the discard capability. This is the case that
   * makes them different: with auto-lock off, a pad staff token gets
   * `canOverrideLocked` here — and must still not be able to throw away a bout
   * that has already been fought.
   */
  it('with auto-lock OFF, staff gain the lock override but NOT the discard power', async () => {
    const { svc } = build({ match: matchRow({ lockConfigJson: { autoLockEnabled: false } }) });
    const actor = await svc.authorizeMatchUnlock(staffRequest(), MATCH);
    expect(actor.canOverrideLocked).toBe(true);
    expect(actor.canDiscardDependentResults).toBeUndefined();
  });

  it('with auto-lock OFF, assigned staff may reopen — and gain the override', async () => {
    // The spread-then-override is the point: the inner call returns
    // `canOverrideLocked: false` and this method flips it to true. Asserting
    // only "resolves" would pass on a version that forgot the flip.
    const { svc } = build({ match: matchRow({ lockConfigJson: { autoLockEnabled: false } }) });
    await expect(svc.authorizeMatchUnlock(staffRequest(), MATCH)).resolves.toEqual({
      staffAccountId: 'staff-1',
      canOverrideLocked: true,
    });
  });

  it('with auto-lock OFF, an unassigned piste is still refused', async () => {
    const { svc } = build({
      assigned: false,
      match: matchRow({ lockConfigJson: { autoLockEnabled: false } }),
    });
    await expect(svc.authorizeMatchUnlock(staffRequest(), MATCH)).rejects.toThrow(
      /not assigned to this Lice/i,
    );
  });

  it('with auto-lock OFF, the role gate still holds', async () => {
    const { svc } = build({
      account: accountRow('checkin'),
      match: matchRow({ lockConfigJson: { autoLockEnabled: false } }),
    });
    await expect(svc.authorizeMatchUnlock(staffRequest(), MATCH)).rejects.toThrow(
      /role cannot use this surface/i,
    );
  });
});

describe('authorizeExchangeScoring', () => {
  it('resolves the match from the exchange and hands off', async () => {
    const { svc } = build({ exchange: 'found' });
    await expect(svc.authorizeExchangeScoring(staffRequest(), 'exchange-1')).resolves.toEqual({
      staffAccountId: 'staff-1',
      canOverrideLocked: false,
    });
  });

  it('404s an unknown exchange without touching the match', async () => {
    const { svc, from } = build({ exchange: 'missing' });
    await expect(svc.authorizeExchangeScoring(staffRequest(), 'nope')).rejects.toMatchObject({
      status: 404,
      response: { message: 'Exchange not found', code: 'exchange_not_found' },
    });
    expect(queriedTables(from)).not.toContain('matches');
  });

  it('surfaces a driver error rather than reporting not-found: a fault, in our words', async () => {
    quietFailedCalls();
    const { svc } = build({ exchange: { error: 'connection reset' } });
    await expect(svc.authorizeExchangeScoring(staffRequest(), 'x')).rejects.toEqual(
      new OwnWordsError('the read of exchanges: no code'),
    );
  });
});

/**
 * Ruling 1148: a blip on a read of the authz is a fault (a 500), which the pad's queue sends
 * again by itself and the pad's undo asks again. As a 400 (the database's text), the queue held a
 * press in Review at once, and the undo took it as a verdict and dropped it.
 */
describe('a failed read of the authz is a fault', () => {
  it.each(['event_staff_accounts', 'matches', 'event_staff_lice_assignments'])(
    'a queued write of a tablet: the read of %s',
    async (table) => {
      quietFailedCalls();
      const { svc } = build({ faults: [table] });
      await expect(
        svc.authorizeMatchScoring(staffRequest(), MATCH, 'leave-to-handler'),
      ).rejects.toEqual(new OwnWordsError(`the read of ${table}: no code`));
    },
  );

  it('a queued write of a signed-in scorekeeper: the read of matches', async () => {
    quietFailedCalls();
    const { svc, assertOrgRole } = build({ userId: 'user-1', faults: ['matches'] });
    await expect(
      svc.authorizeMatchScoring(bareRequest(), MATCH, 'leave-to-handler'),
    ).rejects.toEqual(new OwnWordsError('the read of matches: no code'));
    expect(assertOrgRole).not.toHaveBeenCalled();
  });

  it("a tablet's undo of a hit: the read of the Event", async () => {
    quietFailedCalls();
    const { svc } = build({ exchange: 'found', faults: ['events'] });
    await expect(svc.authorizeExchangeScoring(staffRequest(), 'exchange-1')).rejects.toEqual(
      new OwnWordsError('the read of events: no code'),
    );
  });

  it.each([
    ['match_penalties', { penalty: { error: 'connection reset' } }],
    ['match_protests', { protest: { error: 'connection reset' } }],
  ] as const)("a tablet's undo of an entry: the read of %s", async (table, seed) => {
    quietFailedCalls();
    const { svc, from } = build(seed);
    await expect(svc.authorizeEntryScoring(staffRequest(), table, 'entry-1')).rejects.toEqual(
      new OwnWordsError(`the read of ${table}: no code`),
    );
    expect(queriedTables(from)).not.toContain('matches');
  });

  it('a refusal the read meets stays a 400, in our words', async () => {
    quietFailedCalls();
    const { svc } = build({ refused: ['event_staff_lice_assignments'] });
    const refused = svc.authorizeMatchScoring(staffRequest(), MATCH, 'leave-to-handler');
    await expect(refused).rejects.toBeInstanceOf(BadRequestException);
    await expect(refused).rejects.toThrow(DATABASE_REFUSED_MESSAGE);
  });
});

describe('authorizeEntryScoring', () => {
  it('resolves the match from the penalty and hands off', async () => {
    const { svc } = build({ penalty: 'found' });
    await expect(
      svc.authorizeEntryScoring(staffRequest(), 'match_penalties', 'penalty-1'),
    ).resolves.toMatchObject({ staffAccountId: 'staff-1' });
  });

  it('404s an unknown penalty without touching the match', async () => {
    const { svc, from } = build({ penalty: 'missing' });
    await expect(
      svc.authorizeEntryScoring(staffRequest(), 'match_penalties', 'nope'),
    ).rejects.toMatchObject({
      status: 404,
      response: { message: 'Penalty not found', code: 'penalty_not_found' },
    });
    expect(queriedTables(from)).not.toContain('matches');
  });

  it('resolves the match from the protest and hands off', async () => {
    const { svc, from } = build({ protest: 'found' });
    await expect(
      svc.authorizeEntryScoring(staffRequest(), 'match_protests', 'protest-1'),
    ).resolves.toMatchObject({ staffAccountId: 'staff-1' });
    expect(selectsFor(from, 'match_protests')).toEqual(['match_id']);
  });

  it('404s an unknown protest without touching the match', async () => {
    const { svc, from } = build({ protest: 'missing' });
    await expect(
      svc.authorizeEntryScoring(staffRequest(), 'match_protests', 'nope'),
    ).rejects.toMatchObject({
      status: 404,
      response: { message: 'Protest not found', code: 'protest_not_found' },
    });
    expect(queriedTables(from)).not.toContain('matches');
  });
});

describe('authorizeForfeitOrganizer', () => {
  it('routes to the ORGANIZER check, not the scoring one', async () => {
    // The failure this exists for: swapping the delegate to
    // `authorizeMatchScoring` would let assigned piste staff reverse a forfeit.
    // A staff cookie must be refused with the organizer message, not admitted.
    const { svc } = build({ forfeit: 'found' });
    await expect(svc.authorizeForfeitOrganizer(staffRequest(), 'forfeit-1')).rejects.toThrow(
      /Organizer session required/i,
    );
  });

  it('admits an editor', async () => {
    const { svc, assertOrgRole } = build({
      userId: 'user-1',
      forfeit: 'found',
    });
    await expect(svc.authorizeForfeitOrganizer(bareRequest(), 'forfeit-1')).resolves.toEqual({
      userId: 'user-1',
      canOverrideLocked: true,
      canDiscardDependentResults: true,
    });
    expect(assertOrgRole).toHaveBeenCalledWith(ORG, 'user-1', 'editor');
  });

  it('404s an unknown forfeit', async () => {
    const { svc } = build({ userId: 'user-1', forfeit: 'missing' });
    await expect(svc.authorizeForfeitOrganizer(bareRequest(), 'nope')).rejects.toThrow(
      /Forfeit not found/i,
    );
  });
});
