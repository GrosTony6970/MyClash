/**
 * public-routes.test.ts — the @Public() surface, read from the real decorators.
 *
 * WHY THIS EXISTS: this repo has a demonstrated habit of declarations drifting
 * from the behaviour they describe, with nothing checking —
 * check-api-route-security.mjs declared postures it never verified (7 turned out
 * false); assignment-board.service.ts cites a "scorekeeper check" that was never
 * written; EventReadOnlyGuard resolved params['matchId'] on routes that are all
 * matches/:id, so its branch was dead and it failed open — an archived event
 * stayed re-schedulable (fixed since; the guard now matches on the PATH, and
 * event-readonly.guard.test.ts pins it). A hand-maintained list of public
 * routes would rot the same way.
 *
 * So this does not read a list — it reflects the ACTUAL decorator metadata Nest
 * will use at runtime, and pins it. Adding @Public() to a route is a deliberate
 * decision to expose it to the internet; this makes that decision show up as a
 * reviewed diff instead of a silent one-line change.
 *
 * Two assertions:
 *   1. the exact set of @Public() routes matches the reviewed snapshot below
 *   2. no @Public() route uses a destructive verb (the invariant that matters)
 */

import { readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import 'reflect-metadata';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { beforeAll, describe, expect, it } from 'vitest';
import { IS_PUBLIC_KEY } from './public.decorator';

const VERB: Record<number, string> = {
  0: 'GET',
  1: 'POST',
  2: 'PUT',
  3: 'DELETE',
  4: 'PATCH',
  5: 'ALL',
  6: 'OPTIONS',
  7: 'HEAD',
};

/**
 * Every route reachable without an identity once AUTH_GUARD_MODE=enforce.
 *
 * Each entry is backed by a caller that sends no credentials — see the commit
 * history for the per-route evidence. If this test fails, you either exposed a
 * route to the internet or stopped exposing one: make sure that is what you
 * meant, then update this list in the same commit.
 */
const EXPECTED_PUBLIC = [
  // ── identity discovery: must answer `anonymous` with a 200, never 401 ──
  'GET /auth/me',
  'GET /me',
  // ── pre-session bootstrap: the caller has no identity yet, by definition ──
  'GET /auth/callback',
  'GET /auth/check-slug',
  'POST /auth/logout',
  'POST /auth/magic-link',
  'POST /auth/oauth/session',
  'POST /auth/password-login',
  'POST /auth/public-choose-password',
  'POST /auth/public-login',
  'POST /auth/public-password-reset',
  'POST /auth/public-password-reset-confirm',
  'POST /auth/public-signup',
  'POST /auth/signup',
  'POST /auth/signup-choose-password',
  'POST /events/:eventId/guest-sessions', // mints the guest cookie
  'POST /events/:eventId/photos', // a photo from the Event's QR link; the link's token is its lock (Q1, 2026-11-04)
  'GET /events/:eventId/photos/public', // the Event's approved photos, for whoever may see the Event
  'POST /events/:eventId/photos/:photoId/report', // a phone's Report of a public photo (ruling 428)
  'POST /staff-auth/login', // mints the staff cookie — web-staff dies without it
  'POST /staff-auth/logout', // idempotent; reads no identity
  // ── ops ──
  'GET /health', // docker healthcheck + deploy/rollback smoke tests
  // Post-deploy "what is running?" check + uptime monitors, which have no
  // session. Narrow projection (version/commit/deployedAt) — the full manifest
  // stays on PlatformRoleGuard. NB: served at /api/v1/version; this list reflects
  // controller metadata, which the global prefix is not part of.
  'GET /version',
  'GET /public/feature-flags', // polled by every app before login
  // Catalogues with nothing private in them: the coded rulesets, the AI model
  // labels (no keys, no pricing) and the Web Push public key.
  'GET /rulesets',
  'GET /ai/models',
  'GET /notifications/vapid-public-key',
  // The weapon catalogue (ruling 99): weapon names and an active flag, nothing
  // about a person; web-public's Event list and fighter directory call it with
  // no login.
  'GET /weapons',
  // The link emailed to the NEW address lands here. The 256-bit token is the
  // credential, as for the claim link and the event pass.
  'GET /persons/me/email-change/confirm',
  // Read by the marketing site at the apex domain, from the browser, above the
  // fold on a page that has no login. Three integers — public events, clubs,
  // fighters — and nothing that names or could re-identify anybody. It replaces
  // three hardcoded figures that were not true.
  'GET /public/site-stats',
  // ── MCP connector discovery ──
  // Claude reads the resource metadata (RFC 9728) before it has any token.
  'GET /.well-known/oauth-protected-resource',
  'GET /.well-known/oauth-protected-resource/api/v1/mcp',
  // The MCP door: public to the login check so that the door, not AuthGuard, answers the 401
  // with the challenge Claude reads; closed by McpDoorGuard, which lets through a Claude
  // connector token sent as a Bearer and nothing else. The test "closes every mcp-door route
  // with the MCP guard" below holds that no door route lacks it. The GET only answers 405.
  'GET /mcp',
  'POST /mcp',
  // ── public event site (web-public, logged out) ──
  // The club search (ruling 98): a club row names nobody. Archived clubs only
  // for platform staff.
  'GET /clubs',
  'GET /clubs/:slug',
  'GET /events',
  'GET /events/:eventId/lices',
  'GET /events/:eventId/live-state',
  // The public person page's header (ruling 121a): the schedule's bar, nothing private.
  'GET /events/:eventId/people/:personId',
  'GET /events/:eventId/people/:personId/schedule',
  'GET /events/:eventId/persons/lookup',
  'GET /events/:eventId/programme',
  // The planner sheet beside it (ruling 85): the same draft gate, nothing personal.
  'GET /events/:eventId/programme/config',
  'GET /events/:eventId/schedule',
  // An Event's logo and hero image: a draft Event answers an outsider exactly as
  // an unknown one (rulings 81-83).
  'GET /events/:eventId/theme',
  'GET /events/:eventId/tournaments',
  // The venues an Event uses and a Tournament's venue per phase: a hidden Event or
  // Tournament answers an outsider exactly as an unknown one (rulings 81-83, 96).
  'GET /events/:eventId/venues',
  'GET /events/:eventSlug/lices/:liceName/current',
  'GET /events/:eventSlug/participants',
  'GET /events/:eventSlug/public-workshop-breaks', // break bars on the public workshop grid
  'GET /events/:eventSlug/public-workshops',
  'GET /events/:eventSlug/tournaments/:tournamentSlug/pools-with-matches',
  'GET /events/:eventSlug/tournaments/:tournamentSlug/standings',
  // A team Tournament's teams and a team's page (slice 4, A4): the Event's and the Tournament's
  // gates (a hidden one answers 404); no Person id, no seed, no `checked` on the wire.
  'GET /events/:eventSlug/tournaments/:tournamentSlug/teams',
  'GET /events/:eventSlug/tournaments/:tournamentSlug/teams/:teamSlug',
  'GET /events/:slug',
  'GET /events/slug/:eventSlug/venues',
  // An emailed event pass lands here before its holder has any session, and an
  // unclaimed roster entry has no way to get one. Possession of the 256-bit
  // token IS the credential — the same posture as the claim and email-change
  // links. The projection is the boundary: the fighter's own name plus the
  // event name/slug/date, all of which were already in the inbox that received
  // the link. A wrong token and an expired one return the same 404, so this
  // cannot be used to discover which tokens exist.
  'GET /event-passes/:token',
  // The anonymous fighter directory behind /fighters. Deliberately NOT
  // GET /fighters, which is a signed-in people search over every global person
  // -- this one returns only claimed accounts that are listed in the directory,
  // and the predicate is baked into the RPC rather than left to the caller.
  'GET /fighters/public',
  'GET /fighters/:slug',
  'GET /fighters/:slug/career',
  'GET /fighters/:slug/matches',
  'GET /fighters/:slug/rating-history',
  'GET /fighters/:slug/referee-stats',
  // The bouts between two fighters (rulings 1740, 1741): a hidden or unknown one has nothing to show.
  'GET /fighters/:slug/versus/:otherSlug',
  // League scoring systems and their history (ruling 74): written by platform
  // admins only, nothing private in them.
  'GET /admin/league-scoring-systems',
  'GET /admin/league-scoring-systems/:id/versions',
  'GET /leagues',
  'GET /leagues/:leagueId/club-standings',
  'GET /leagues/:leagueId/final-report.csv',
  'GET /leagues/:leagueId/final-report.print.html',
  'GET /leagues/:leagueId/member-events',
  'GET /leagues/:leagueId/standings',
  'GET /leagues/:slug',
  'GET /matches/:id',
  // The projector's four reads. /clock was the odd one out — undecorated, and
  // resolving anonymously only because the guard still runs in shadow mode.
  // useLiveMatch swallows a non-OK clock response, so enforcing the guard would
  // have frozen every TV timer with no error rather than failing loudly.
  'GET /matches/:id/clock',
  'GET /matches/:id/display',
  'GET /matches/:id/exchanges',
  // The bouts between its two Fighters (rulings 1740, 1741): the bout's own gate, and nothing on a
  // profile the public may not know of.
  'GET /matches/:id/head-to-head',
  // The pad's prev/next tiles: a hidden bout answers as an unknown one, and an
  // outsider's neighbours skip an unpublished Tournament's bouts (rulings 81-83).
  'GET /matches/:id/neighbors',
  // A team bout's declared pair, read as its line-ups are: a hidden bout answers no pair (0301).
  'GET /matches/:id/orders',
  // Who was on the piste for each team, read as its protests are: a hidden bout answers [] (0296).
  'GET /matches/:id/lineups',
  'GET /matches/:id/penalties',
  // What the TVs say of the two sides of a final: the bout's own gate, and nothing of a profile the
  // public may not open (ruling 1826).
  'GET /matches/:id/presentation',
  // A bout's protests, read as its cards are: a hidden bout answers [] (0276).
  'GET /matches/:id/protests',
  // A bout's score corrections, read as its cards are: a hidden bout answers [] (0376).
  'GET /matches/:id/score-corrections',
  'GET /matches/:id/summary',
  // Who scored for each team, asked once at the end of a team bout (slice 4, call 15): a hidden
  // bout, an unknown one and one that is not two teams answer 404; no Person and no id on the wire.
  'GET /matches/:id/team-scorers',
  // The People hub's search cards, which never need a login (ruling 84): no
  // draft or test Event, no hidden Tournament, the country as the fighter allows.
  'GET /me/people/context',
  // Anonymous organiser directory for /organisers: active organisations only,
  // same projection as the profile below (no contact_email, no status).
  'GET /organizations/public',
  // Anonymous organiser profile for /o/[slug]. Deliberately NOT
  // /organizations/slug/:slug — that one returns contact_email + status.
  'GET /organizations/public/:slug',
  // A phase's fight card, which is what the public event page draws. It always
  // said "(public)" in its own summary and sat next to five @Public() siblings,
  // but carried no decorator and no check: it demanded an account and then asked
  // nothing of it, so any signed-in stranger could read a DRAFT event's card.
  // `canReadPhase` is what makes this safe to open — a draft Event or Tournament
  // lists nothing to everyone outside its club and staff, anonymous or not.
  'GET /phases/:phaseId/matches',
  // The ops agent's door (ops agent design, section 2): public to the login check because the
  // agent has no login, and closed by AgentKeyGuard, which asks for the agent key. The test
  // "closes every agent-door route with the key guard" below holds that no door route lacks it.
  'GET /ops-agent/activity',
  'GET /ops-agent/backup-history',
  'GET /ops-agent/backups',
  'GET /ops-agent/ci',
  'GET /ops-agent/waiting',
  'GET /ops-agent/server',
  'GET /ops-agent/container-detail',
  'GET /ops-agent/containers',
  'GET /ops-agent/events/live',
  'GET /ops-agent/health-history',
  'GET /ops-agent/host',
  'GET /ops-agent/logs/:service',
  'GET /ops-agent/runtime-health',
  'GET /ops-agent/tls',
  'GET /ops-agent/traffic',
  'GET /ops-agent/versions',
  'POST /ops-agent/backups',
  'POST /ops-agent/containers/:service/:action',
  'POST /ops-agent/disk/prune',
  'POST /ops-agent/tls/renew',
  // Published AI content only: each content type decides who may read its
  // entity — a hidden Tournament's recap and an erased fighter's insight answer
  // null, exactly like nothing published (rulings 81-83).
  'GET /public/generated-content/:type/:entityId',
  // The staff login page's event picker. Public by necessity: staff usernames
  // are unique per EVENT, so there is no namespace to authenticate a username
  // against until an event has been chosen — the picker cannot sit behind the
  // login it feeds. Six fields only (id, slug, name, startDate, status, kind),
  // built field-by-field rather than spread from the row, and only for events
  // with at least one ACTIVE staff account. That projection is the boundary;
  // staff.service.picker.test.ts asserts both halves of it.
  'GET /staff-auth/events',
  'GET /tournaments/:id/stats/fighters',
  'GET /tournaments/:id/stats/overview',
  'GET /tournaments/:id/stats/target-values',
  // The rules the referee's pad draws. The pad reads it with its staff cookie; a
  // hidden Tournament answers an outsider the unknown id's 404 (rulings 81-83, 95).
  'GET /tournaments/:id/match-config',
  'GET /tournaments/:tournamentId/phase-venues',
  'GET /tournaments/:tournamentId/pool-standings',
  // The final places: what the public final ranking page shows, the same list as the standings'.
  'GET /tournaments/:tournamentId/final-ranking',
  // Swiss rounds and standings: the same results already printed on the wall
  // and announced over the PA, read by a spectator with no account.
  'GET /tournaments/:tournamentId/swiss',
  'GET /tournaments/:tournamentId/swiss-standings',
  'GET /workshops/slug/:slug',
].sort();

/**
 * A public route may read. It may not destroy.
 *
 * POST is allowed only for the bootstrap routes that mint a session or are
 * idempotent, or for an anonymous contribution to an Event, each with its lock
 * and a per-phone limit (operator rulings Q1, 2026-11-04, and 428: Event
 * photos): a photo, locked by the Event's QR secret; a Report, which only names
 * a photo already public and hides nothing — enumerated, never a blanket. DELETE/PUT/PATCH are never allowed:
 * that rule alone would have blocked the 33 unauthenticated mutating routes this
 * work exists to close, among them DELETE /events/:eventId/programme/full and
 * DELETE /registrations/:id.
 */
/**
 * The ops agent's actions (slice 4). Public to the login check only: `@AgentDoor()` puts
 * `AgentKeyGuard` on them, which refuses every caller but a live agent key (the test below
 * holds every door route to that guard). Not session bootstrap, so listed apart.
 */
const AGENT_DOOR_POSTS = new Set([
  'POST /ops-agent/backups',
  'POST /ops-agent/containers/:service/:action',
  'POST /ops-agent/disk/prune',
  'POST /ops-agent/tls/renew',
]);

/**
 * The MCP door (`@McpDoor()`). Public to the login check only: `McpDoorGuard` refuses every
 * caller but a Claude connector token sent as a Bearer (the test below holds every door route to
 * that guard). Not session bootstrap, so listed apart.
 */
const MCP_DOOR_POSTS = new Set(['POST /mcp']);

const PUBLIC_POST_ALLOWLIST = new Set([
  'POST /auth/logout',
  'POST /auth/magic-link',
  'POST /auth/oauth/session',
  'POST /auth/password-login',
  'POST /auth/public-choose-password',
  'POST /auth/public-login',
  'POST /auth/public-password-reset',
  'POST /auth/public-password-reset-confirm',
  'POST /auth/public-signup',
  'POST /auth/signup',
  'POST /auth/signup-choose-password',
  'POST /events/:eventId/guest-sessions',
  'POST /events/:eventId/photos',
  'POST /events/:eventId/photos/:photoId/report',
  'POST /staff-auth/login',
  'POST /staff-auth/logout',
]);

type Row = { route: string; verb: string; isPublic: boolean; guards: string[] };

/** The names of the guards `@UseGuards` put on a class or a handler. */
function guardNames(target: object): string[] {
  const guards = (Reflect.getMetadata(GUARDS_METADATA, target) ?? []) as Array<{ name?: string }>;
  return guards.map((g) => g.name ?? '');
}

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return path.endsWith('.controller.ts') ? [path] : [];
  });
}

/**
 * Deliberately fs + dynamic import rather than `import.meta.glob`: the glob is a
 * vitest-only feature, and `nest build` compiles this file too (that is why the
 * repo builds the API rather than trusting `tsc --noEmit`). A glob here passes
 * the test run and breaks the Docker build.
 */
async function collectRoutes(): Promise<Row[]> {
  const files = controllerFiles(join(__dirname, '..', '..', 'modules'));
  const rows: Row[] = [];

  for (const file of files) {
    // Plain absolute path with forward slashes — NOT pathToFileURL: this repo's
    // checkout path contains a space, which the file:// URL percent-encodes and
    // vitest's resolver then fails to load.
    const mod = (await import(file.split(sep).join('/'))) as Record<string, unknown>;
    for (const exported of Object.values(mod)) {
      if (typeof exported !== 'function' || !(exported as { prototype?: object }).prototype) {
        continue;
      }
      const cls = exported as { prototype: object };
      const prefix = Reflect.getMetadata(PATH_METADATA, exported) as string | undefined;
      if (prefix === undefined) continue; // not a @Controller

      const classPublic = Reflect.getMetadata(IS_PUBLIC_KEY, exported) === true;

      for (const name of Object.getOwnPropertyNames(cls.prototype)) {
        if (name === 'constructor') continue;
        const handler = (cls.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function') continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        if (path === undefined) continue; // not a route

        const verb = VERB[Reflect.getMetadata(METHOD_METADATA, handler) as number] ?? 'UNKNOWN';
        const full = `/${[prefix, path].filter((p) => p && p !== '/').join('/')}`.replace(
          /\/+/g,
          '/',
        );
        rows.push({
          route: `${verb} ${full}`,
          verb,
          isPublic: classPublic || Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true,
          guards: [...guardNames(exported), ...guardNames(handler)],
        });
      }
    }
  }
  return rows;
}

describe('@Public() route surface', () => {
  let rows: Row[] = [];

  beforeAll(async () => {
    rows = await collectRoutes();
  }, 180_000);

  it('finds the controller metadata at all (guards the reflection itself)', () => {
    // If this breaks, every other assertion here silently passes on an empty set.
    expect(rows.length).toBeGreaterThan(500);
    expect(rows.some((r) => r.route === 'GET /health')).toBe(true);
  });

  it('exposes exactly the reviewed set of routes to anonymous callers', () => {
    const actual = rows
      .filter((r) => r.isPublic)
      .map((r) => r.route)
      .sort();
    expect(actual).toEqual(EXPECTED_PUBLIC);
  });

  it('closes every agent-door route with the key guard', () => {
    // Every verb (M3): the actions are POSTs.
    const door = rows.filter((r) => r.isPublic && r.route.includes(' /ops-agent/'));
    expect(door.length).toBe(20);
    expect(door.filter((r) => !r.guards.includes('AgentKeyGuard')).map((r) => r.route)).toEqual([]);
  });

  it('closes every mcp-door route with the MCP guard', () => {
    const door = rows.filter((r) => r.isPublic && /^\w+ \/mcp(\/|$)/.test(r.route));
    expect(door.map((r) => r.route).sort()).toEqual(['GET /mcp', 'POST /mcp']);
    expect(door.filter((r) => !r.guards.includes('McpDoorGuard')).map((r) => r.route)).toEqual([]);
  });

  it('never exposes a destructive verb publicly', () => {
    const destructive = rows
      .filter((r) => r.isPublic && ['DELETE', 'PUT', 'PATCH'].includes(r.verb))
      .map((r) => r.route);
    expect(destructive).toEqual([]);
  });

  it('only exposes POST publicly for enumerated session-bootstrap routes', () => {
    const unexpected = rows
      .filter(
        (r) =>
          r.isPublic &&
          r.verb === 'POST' &&
          !PUBLIC_POST_ALLOWLIST.has(r.route) &&
          !AGENT_DOOR_POSTS.has(r.route) &&
          !MCP_DOOR_POSTS.has(r.route),
      )
      .map((r) => r.route);
    expect(unexpected).toEqual([]);
  });

  it('keeps the public surface a small minority of the API', () => {
    const publicCount = rows.filter((r) => r.isPublic).length;
    // ~10% today. A jump means someone widened the surface a lot at once.
    expect(publicCount / rows.length).toBeLessThan(0.2);
  });
});
