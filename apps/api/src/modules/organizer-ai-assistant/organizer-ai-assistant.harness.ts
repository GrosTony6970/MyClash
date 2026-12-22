/**
 * The doubles the organizer AI assistant's service tests share.
 *
 * Split out when `organizer-ai-assistant.service.test.ts` reached the 400-line
 * cap, so the draft cases and the apply cases can live in two files with one copy
 * of the doubles. Test-only: `apps/api/tsconfig.build.json` lists it by path, and
 * `scripts/check-test-code-leak.mjs` proves nothing in the emit imports it.
 *
 * Vitest gives each test file its own module registry, so the two files never
 * share these mocks at run time.
 */
import { vi, type Mock } from 'vitest';
import { OrganizerAIAssistantService } from './organizer-ai-assistant.service';
import {
  applyPreview,
  checkAutoAssign,
  checkPoolCrew,
  dutiesOutsideDays,
  qualifications,
  refereeLock,
} from './referee-drafts.fixtures';

/**
 * The ids the service tests name, uuid-shaped: the draft check refuses any other value in an
 * id field (`checkIds`), as the database would.
 */
export const MATCH_1 = 'a0000000-0000-4000-8000-000000000001';
export const MATCH_2 = 'a0000000-0000-4000-8000-000000000002';
export const MATCH_3 = 'a0000000-0000-4000-8000-000000000003';
export const LICE_1 = 'b0000000-0000-4000-8000-000000000001';
export const LICE_2 = 'b0000000-0000-4000-8000-000000000002';
export const TOURNAMENT_1 = 'c0000000-0000-4000-8000-000000000001';
export const TOURNAMENT_9 = 'c0000000-0000-4000-8000-000000000009';
export const PERSON_1 = 'd0000000-0000-4000-8000-000000000001';
export const POOL_1 = 'e0000000-0000-4000-8000-000000000001';

/**
 * A query builder whose filters chain and whose terminals resolve to one canned
 * result. Typed by hand: exported, its inferred type is too large for the
 * compiler to write out (TS7056).
 */
export interface Chain {
  select: Mock<(...args: unknown[]) => Chain>;
  eq: Mock<(...args: unknown[]) => Chain>;
  in: Mock<(...args: unknown[]) => Chain>;
  order: Mock<(...args: unknown[]) => Chain>;
  limit: Mock<(...args: unknown[]) => Chain>;
  insert: Mock<(...args: unknown[]) => Chain>;
  update: Mock<(...args: unknown[]) => Chain>;
  maybeSingle: Mock<() => Promise<unknown>>;
  single: Mock<() => Promise<unknown>>;
}

export const mockSupabaseFrom = vi.fn();
export const mockGenerateWithCap = vi.fn();
const mockAssertOrgRole = vi.fn();
export const mockCreateTournament = vi.fn();
export const mockGeneratePools = vi.fn();
export const mockGenerateBracket = vi.fn();

const supabase = { service: { from: mockSupabaseFrom } };
const aiUsage = { generateWithCap: mockGenerateWithCap };
const orgs = { assertOrgRole: mockAssertOrgRole };
/** The Event's own writers, which Claude's Event drafts apply through (slice S3). */
export const mockUpdateEvent = vi.fn();
export const mockPublishEvent = vi.fn();
export const mockUnpublishEvent = vi.fn();
/** A Tournament's Publish and Unpublish, which Claude's Tournament status drafts apply through (S5). */
export const mockPublishTournament = vi.fn();
export const mockUnpublishTournament = vi.fn();
/** A Tournament's settings save, which Claude's settings drafts check and apply through (S5). */
export const mockUpdateTournament = vi.fn();
/** A Tournament's Delete, which Claude's delete drafts apply through (S5). */
export const mockDeleteTournament = vi.fn();
const events = {
  updateTournament: mockUpdateTournament,
  deleteTournament: mockDeleteTournament,
  createTournament: mockCreateTournament,
  updateEvent: mockUpdateEvent,
  publishEvent: mockPublishEvent,
  unpublishEvent: mockUnpublishEvent,
  publishTournament: mockPublishTournament,
  unpublishTournament: mockUnpublishTournament,
};
const phases = { generateBracket: mockGenerateBracket };
/** The pool rounds' checks and writes, which Claude's pool round drafts go through (slice S7). */
export const mockCheckPrepareRound = vi.fn();
export const mockPrepareRound = vi.fn();
export const mockCheckDrawRound = vi.fn();
export const mockDrawRound = vi.fn();
/**
 * The one caller of the Pool writers, which re-checks the out entrants after the write (ruling
 * 1375): the assistant's Pools go through it, never through `PhasesService`.
 */
const boutWrites = {
  generatePools: mockGeneratePools,
  checkPrepareRound: mockCheckPrepareRound,
  prepareRound: mockPrepareRound,
  checkDrawRound: mockCheckDrawRound,
  drawRound: mockDrawRound,
};
/** The pistes' owner, which Claude's piste drafts apply through (slice S4). */
export const mockCreateManyLices = vi.fn();
export const mockUpdateLice = vi.fn();
export const mockDeleteLice = vi.fn();
const lices = { createMany: mockCreateManyLices, update: mockUpdateLice, delete: mockDeleteLice };
/** The venues' owner, which Claude's venue drafts apply through (slice S4). */
export const mockEnsureEventVenueLinked = vi.fn();
const venues = { ensureEventVenueLinked: mockEnsureEventVenueLinked };
/** The roster's owner, which Claude's people drafts apply through (slice S6). */
export const mockAddPeople = vi.fn();
const persons = { addPeople: mockAddPeople };
/** The entries' owner, which Claude's registrations drafts apply through (slice S6). */
export const mockCreateRegistration = vi.fn();
const registrations = { create: mockCreateRegistration };
/** "Unassign from"'s owner, which Claude's removal drafts check and apply through (slice S6). */
export const mockForceDeleteRegistration = vi.fn();
const assignments = { forceDeleteRegistration: mockForceDeleteRegistration };

/** The owners of the teams: a test of the drafts of teams puts the real ones here (slice S9). */
export const teamOwners: Record<
  'teams' | 'teamRosters' | 'teamDraw' | 'teamStatus' | 'teamComposition',
  unknown
> = { teams: {}, teamRosters: {}, teamDraw: {}, teamStatus: {}, teamComposition: {} };

export function chain(
  result: { data?: unknown; error?: unknown } = { data: null, error: null },
): Chain {
  const base: Chain = {
    select: vi.fn(() => base),
    eq: vi.fn(() => base),
    in: vi.fn(() => base),
    order: vi.fn(() => base),
    limit: vi.fn(() => base),
    insert: vi.fn(() => base),
    update: vi.fn(() => base),
    maybeSingle: vi.fn(() => Promise.resolve(result)),
    single: vi.fn(() => Promise.resolve(result)),
  };
  return base;
}

/**
 * The one owner of putting a Match on a piste. `schedule_match` hands it a
 * batch; it checks the Lice, refuses a busy strip and refreshes the fighters'
 * alerts. Doubled here — its behaviour is `match-placement.service.test.ts`'s,
 * and what these cases own is the batch the assistant builds.
 */
export const placement = { placeMatches: vi.fn().mockResolvedValue(undefined) };

/**
 * The one referee checker, through the board. Doubled: what it answers is
 * `assignment-board.judge-write.test.ts`'s; what the assistant owns is the question it
 * asks and that it never confirms (`organizer-ai-assistant.assign-referee.test.ts`).
 */
export const refereeBoard = {
  setBoutRole: vi.fn().mockResolvedValue(undefined),
  setPoolRole: vi.fn().mockResolvedValue({ skippedMatchIds: [], startedMatchIds: [] }),
  dutiesOutsideDays,
  checkPoolCrew,
  checkAutoAssign,
  applyPreview,
};

/** The service on the doubles; `placementOwner` replaces the placement double (the real one). */
export function service(placementOwner: unknown = placement) {
  return new OrganizerAIAssistantService(
    supabase as never,
    aiUsage as never,
    orgs as never,
    events as never,
    phases as never,
    placementOwner as never,
    refereeBoard as never,
    boutWrites as never,
    lices as never,
    venues as never,
    persons as never,
    registrations as never,
    assignments as never,
    qualifications as never,
    refereeLock as never,
    teamOwners.teams as never,
    teamOwners.teamRosters as never,
    teamOwners.teamDraw as never,
    teamOwners.teamStatus as never,
    teamOwners.teamComposition as never,
  );
}

/** The state every case starts from: an organiser the org check lets through, and a pool-plan draft. */
export function resetHarness(): void {
  vi.clearAllMocks();
  mockAssertOrgRole.mockResolvedValue(undefined);
  refereeBoard.setBoutRole.mockResolvedValue(undefined);
  refereeBoard.setPoolRole.mockResolvedValue({ skippedMatchIds: [], startedMatchIds: [] });
  mockGenerateWithCap.mockResolvedValue({
    text: JSON.stringify({
      summary: 'Use four balanced pools.',
      actions: [{ kind: 'generate_pools', tournamentId: TOURNAMENT_1, targetSize: 8 }],
      warnings: [],
    }),
    inputTokens: 20,
    outputTokens: 40,
    costEur: 0.01,
  });
}
