/**
 * Every write route of the API either names the Event it touches, so the
 * archived-Event lock can refuse it, or says why not.
 *
 * The lock (`event-readonly.guard.ts`) lets a write through when its resolver
 * places it in no Event. Each hole it had was a route the resolver could not
 * place: an Event's own `:id` routes, every bout write, then the Tournament's,
 * registration, roster, Workshop and score-correction routes (ruling 222). Each
 * was found by a sweep of one module. This reads every controller.
 *
 * The reviewed lists are in `common/testing/archived-lock-ledger.ts`.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LOCKED_ELSEWHERE,
  NAMED_OPEN,
  NOT_EVENT_OWNED,
  OPEN_ON_PURPOSE,
  PLACED_BY_BODY,
} from '../testing/archived-lock-ledger';
import { readSources } from '../testing/route-authz-scan';
import { scanWriteRoutes, type WriteRoute } from '../testing/write-routes-scan';
import { PLACING_SEGMENTS, placementsOf } from './resolve-event-id';

const SRC = join(__dirname, '..', '..').replace(/\\/g, '/');
const routes = scanWriteRoutes(readSources(SRC));

const ID = '00000000-0000-4000-8000-000000000000';
const placements = (route: WriteRoute) =>
  placementsOf(route.pattern, Object.fromEntries(route.params.map((name) => [name, ID])));
const placed = routes.filter((route) => placements(route).length > 0);
const keys = (lists: Readonly<Record<string, readonly string[]>>) => Object.values(lists).flat();

const LISTS = {
  NOT_EVENT_OWNED: keys(NOT_EVENT_OWNED),
  PLACED_BY_BODY: [...PLACED_BY_BODY],
  LOCKED_ELSEWHERE: keys(LOCKED_ELSEWHERE),
  OPEN_ON_PURPOSE: keys(OPEN_ON_PURPOSE),
  NAMED_OPEN: keys(NAMED_OPEN),
};
const listed = new Set(Object.values(LISTS).flat());

describe('the archived-Event lock, API-wide', () => {
  it('finds the write routes, so an empty sweep cannot pass as a clean one', () => {
    expect(routes.length).toBeGreaterThan(300);
    // NAMED_OPEN is empty since ruling 379: its count is pinned below.
    const { NAMED_OPEN: _unruled, ...ruled } = LISTS;
    for (const [name, list] of Object.entries(ruled)) expect(list.length, name).toBeGreaterThan(0);
  });

  it('places every write route, or the ledger says why it does not', () => {
    const offenders = routes
      .filter((route) => placements(route).length === 0 && !route.allowedOnArchived)
      .filter((route) => !listed.has(route.key))
      .map((route) => route.key);
    expect(
      offenders,
      'the lock cannot tell which Event these routes write to, so it lets them through on an ' +
        'archived Event. Give the route a path the resolver places (`resolve-event-id.ts`), ' +
        'mark it @AllowOnArchivedEvent() with the ruling, or file it in archived-lock-ledger.ts:\n  ' +
        offenders.join('\n  '),
    ).toEqual([]);
  });

  it('keeps no stale ledger line: each one is a route that exists and is still not placed', () => {
    const unplaced = new Set(
      routes
        .filter((route) => placements(route).length === 0 && !route.allowedOnArchived)
        .map((route) => route.key),
    );
    expect([...listed].filter((key) => !unplaced.has(key))).toEqual([]);
  });

  it('files a route under one reason only', () => {
    const all = Object.values(LISTS).flat();
    expect(all.filter((key, i) => all.indexOf(key) !== i)).toEqual([]);
  });

  it('opens on an archived Event exactly the routes a ruling opened', () => {
    expect(routes.filter((route) => route.allowedOnArchived).map((route) => route.key)).toEqual([
      'DELETE admin/leagues/:leagueId/events/:eventId/tournament-links',
      // Event photos (design, "Constraints"): a person in a photo may ask for it to go.
      'DELETE events/:eventId/photos/:photoId',
      'DELETE events/:id',
      // Event photos (slice 6a): she may ask for a photo she sent from her personal space to go.
      'DELETE me/events/:eventId/photos/:photoId',
      // FightBook (slice 5 fold): switching "free to spar now" off removes presence, which is
      // always allowed, even at an Event archived mid-day.
      'DELETE me/fightbook/events/:eventId/free',
      'PATCH admin/events/:eventId/league-tournament-links/:linkId',
      'PATCH deletion-requests/:id/cancel',
      'PATCH exchanges/:id/edit',
      'PATCH exchanges/:id/revert-void',
      'PATCH exchanges/:id/void',
      'PATCH match-forfeits/:id/void',
      'PATCH match-penalties/:id/void',
      'PATCH match-protests/:id/void',
      'PATCH match-score-corrections/:id/void',
      'PATCH persons/:id',
      'PATCH tournament-penalty-reviews/:id',
      'POST admin/events/:eventId/leagues/recompute',
      'POST admin/leagues/:leagueId/events/:eventId/link',
      'POST admin/leagues/:leagueId/tournaments/:tournamentId/link',
      'POST admin/leagues/:leagueId/tournaments/:tournamentId/request',
      'POST admin/review-queue/:type/:id/approve',
      'POST admin/review-queue/:type/:id/reject',
      'POST deletion-requests',
      'POST events/:eventId/feedback',
      // Event photos (ruling 443): a photo still waiting at archive can still be shown.
      'POST events/:eventId/photos/:photoId/approve',
      // Event photos (ruling 447): an archived Event's photos stay public until the deletion
      // date, so a Report still reaches the organiser, who may Keep the photo.
      'POST events/:eventId/photos/:photoId/keep',
      'POST events/:eventId/photos/:photoId/report',
      'POST matches/:id/clock',
      'POST matches/:id/exchanges',
      'POST matches/:id/level-resolution/advance',
      'POST matches/:id/lineups',
      'POST matches/:id/orders',
      'POST matches/:id/penalties',
      'POST matches/:id/protests',
      'POST matches/:id/rounds/advance',
      'POST matches/:id/rounds/end',
      'POST matches/:id/score-corrections',
      'POST workshops/:id/feedback',
    ]);
  });

  it('places every route marked to refuse a completed Event (an unplaced one refuses always)', () => {
    expect(
      routes.filter((r) => r.blockedOnCompleted && placements(r).length === 0).map((r) => r.key),
    ).toEqual([]);
  });

  // Rulings 283, 283a: no assistant draft is applied on a completed Event,
  // whatever it does. The two generate routes are the ones it began with. The
  // chatbot's confirm applies the same drafts through the same service (888).
  it('refuses a completed Event at the assistant’s apply, as at the doors it opens', () => {
    const marked = new Set(routes.filter((r) => r.blockedOnCompleted).map((r) => r.key));
    for (const key of [
      'POST tournaments/:tournamentId/generate-pools',
      'POST tournaments/:tournamentId/generate-bracket',
      'POST events/:eventId/ai-assistant/drafts/:draftId/apply',
      'POST events/:eventId/chat/conversations/:conversationId/proposals/:draftId/confirm',
    ]) {
      expect(marked.has(key), key).toBe(true);
    }
  });

  it('reads each segment of its table for at least one real route', () => {
    const used = new Set(placed.flatMap((route) => placements(route).map((p) => p.segment)));
    expect(PLACING_SEGMENTS.filter((segment) => !used.has(segment))).toEqual([]);
  });

  it('pins the routes it places, and NAMED_OPEN may only shrink', () => {
    // 184: B-Swiss's `POST swiss-phases/:phaseId/reinstate`, placed by its phase.
    // 186: Event photos' `POST events/:eventId/photos` and `…/photos/link/rotate`, placed by
    // their Event: no photo arrives at, and no link is rotated for, an archived Event.
    // 188: the organiser's `POST …/photos/:photoId/approve` and `DELETE …/photos/:photoId`,
    // both opted out (443, privacy) and still placed: the count reads the path, not the mark.
    // 190: the organiser's `POST …/photos/:photoId/keep` and the public `…/report` (447), opted
    // out and placed alike. The public list is a GET: not a write, not counted.
    // 192: a personal space's `POST me/events/:eventId/photos` (locked on archive, as the QR
    // route) and `DELETE me/events/:eventId/photos/:photoId` (opted out), placed by their Event.
    // 193: the organiser's `DELETE workshops/:id`, placed by its Workshop: an archived Event's
    // Workshop is not deleted.
    // 194: `PUT workshop-sessions/:id/enrollments/:personId/check-in`, placed by its session: an
    // archived Event's roster takes no tick.
    // 195: `PATCH workshops/:id/instructors/:globalPersonId/details` (2.6b), placed by its
    // Workshop: an archived Event's Workshop says nothing new about its instructors.
    // 197: its `POST …/details/photo` and `DELETE …/details/photo`, placed alike.
    // 198: `POST me/events/:eventId/join` (568), placed by its Event: nobody joins an archived
    // Event (nor a completed one, 573).
    // 200: FightBook's `PUT`/`DELETE me/fightbook/events/:eventId/free` (slice 5 floor tools),
    // placed by their Event: nobody is free to spar at an archived Event. The `DELETE` (switch
    // off) is opted out (a write that removes presence) and still placed: the count reads the
    // path, not the mark.
    // 201: FightBook's `POST me/fightbook/events/:eventId/calls` (slice 5 floor tools), placed
    // by its Event: nobody posts an open call at an archived Event.
    // 203: a protest's `POST matches/:id/protests` and `PATCH match-protests/:id/void` (0276),
    // placed by their bout and opted out as a card's are: the count reads the path, not the mark.
    // 207: a team's `POST`, `PATCH`, `DELETE` and logo `POST` under
    // `tournaments/:tournamentId/teams` (team Tournaments 1b-1), placed by their Tournament.
    // 208: a team's members `PUT …/teams/:teamId/members` (1c-2a), placed by its Tournament.
    // 209: a line-up's `POST matches/:id/lineups` (0296), placed by its bout and opted out as a
    // protest's is.
    // 210: a team bout's declared orders `POST matches/:id/orders` (0301), placed by its bout and
    // opted out as a line-up's is.
    // 211: a team's "Accept as it is" `POST …/teams/:teamId/accept` (slice 7a T7), placed by its
    // Tournament.
    // 212: a team Tournament's "Refresh ratings" `POST …/teams/refresh-ratings` (slice 7a T8),
    // placed by its Tournament.
    // 213: a team's "Take out" `PATCH …/teams/:teamId/out` (slice 8, D3), placed by its
    // Tournament: an archived Event refuses it, a completed one is the service's (super admin).
    // 214: a pool round's "Prepare" `POST …/pool-rounds/:round/prepare` (S2 part 2, 0315), placed
    // by its Tournament and refused on a completed Event, as Generate Pools.
    // 215: a pool round's "Draw" `POST …/pool-rounds/:round/draw` (0315), placed alike.
    // 216: a reserve's "Replace" `POST pools/:poolId/members/:entrantId/replace` (0316), placed by
    // its Pool and refused on a completed Event.
    // 219: the Armoury's three writes (0325): start a call `POST …/armoury/calls`, a press
    // `POST …/armoury/calls/:callId/rolls` and "Done" `POST …/armoury/calls/:callId/close`, placed
    // by their Tournament and refused on a completed Event.
    // 220: "Draw teams" `POST …/teams/draw` (multi-weapon slice 5), placed by its Tournament and
    // refused on a completed Event, as "New team".
    // 221: the pin of the schedule board `POST events/:eventId/schedule/free` (0355), placed by its
    // Event as the board's save beside it.
    // 223: `PATCH matches/:id` is gone: the bracket page places a bout through the board's save.
    // 224: the step of a bout's presentation `POST matches/:id/presentation-step` (0368), placed by its
    // bout: nobody presents a bout of an archived Event.
    // 225: the organiser's text for the big screen `PUT persons/:id/presentation-text` (0369), placed by
    // its Person and not opted out, unlike the Person's own fields (222b): nothing is presented any more.
    // 226: a Fighter's seed `PATCH registrations/:id/seed`, placed by its entry as its status beside it.
    // 228: a score correction's `POST matches/:id/score-corrections` and
    // `PATCH match-score-corrections/:id/void` (0376), placed by their bout and opted out as a card's
    // are.
    // 229: "Seen" on a winner decision, `POST events/:eventId/live/decisions/:recordId/ack` (0377),
    // placed by its Event and not opted out, as the acknowledgement of a call beside it.
    expect(placed).toHaveLength(229);
    expect(LISTS.NAMED_OPEN).toHaveLength(0);
  });
});

describe('the write-route scan, on a controller made up for the purpose', () => {
  const scan = (text: string) => scanWriteRoutes([{ path: '/x/things.controller.ts', text }]);

  it('joins the controller path to the handler path, and reads both marks', () => {
    const [route, ...rest] = scan(`
      @AllowOnArchivedEvent()
      @Controller('things')
      class ThingsController {
        @Get(':id') read() {}
        @Patch(':id/parts/:partId') @BlockOnCompletedEvent() write() {}
      }`);
    expect(rest).toEqual([]);
    expect(route).toEqual({
      key: 'PATCH things/:id/parts/:partId',
      method: 'PATCH',
      pattern: '/api/v1/things/:id/parts/:partId',
      params: ['id', 'partId'],
      allowedOnArchived: true,
      blockedOnCompleted: true,
    });
  });

  it('refuses a path it cannot read, rather than build a wrong one', () => {
    expect(() => scan(`@Controller() class C { @Post(PATH) write() {} }`)).toThrow(
      'write-routes-scan reads string paths only: PATH',
    );
  });
});
