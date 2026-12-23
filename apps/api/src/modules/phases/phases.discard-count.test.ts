import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateBracketDouble } from '../../common/testing/generate-bracket-double';
import { generatePoolsDouble } from '../../common/testing/generate-pools-double';
import {
  mockSupabase,
  scopedTo,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';

/**
 * The yes carries the count (ruling 288).
 *
 * The owner's confirm names one fought bout. While she reads it, the pad on
 * piste 2 starts a second bout. Her yes said "I accept", not "I accept one", and
 * the server deleted both. Now the discard is the count her confirm named: when
 * the server finds another number, it refuses again with its count. The three
 * doors that delete a phase ask the same gate.
 */
const OWNER = 'a0000000-0000-4000-8000-000000000001';
/** The ruleset pair a Tournament's row always holds: its bouts are stamped with it. */
const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0', entrant_kind: 'individual' };
const orgs = { assertOrgRole: vi.fn(() => Promise.resolve()) };
const frozen = {
  rejectPendingEditsForMatch: vi.fn(() => Promise.resolve([])),
  tellClosedByReset: vi.fn(() => Promise.resolve()),
  pendingEditsOf: vi.fn(() => Promise.resolve([])),
  recordDeletedWithBouts: vi.fn(() => Promise.resolve()),
};

/** `fought` bouts of the phase are fought; a fought bout of another phase is a decoy. */
function tablesOf(type: 'pool' | 'single_elim', fought: number): Record<string, TableSeed> {
  const event = { event_id: 'event-1', events: { organization_id: 'org-1' }, ...TF };
  return {
    phases: {
      rows: [{ id: 'phase-1', tournament_id: 'tournament-1', type, tournaments: event }],
    },
    tournaments: { rows: [{ id: 'tournament-1', weapon: 'longsword', ...event }] },
    matches: {
      rows: [
        { id: 'bout-1', phase_id: 'phase-1', status: fought >= 1 ? 'completed' : 'scheduled' },
        { id: 'bout-2', phase_id: 'phase-1', status: fought >= 2 ? 'running' : 'scheduled' },
        { id: 'bout-elsewhere', phase_id: 'phase-elsewhere', status: 'completed' },
      ],
    },
    audit_log: { rows: [] },
    // Two fighters: a bracket's delete comes after its own refusals, "at least 2" among them.
    registrations: {
      rows: ['reg-1', 'reg-2'].map((id) => ({
        id,
        tournament_id: 'tournament-1',
        status: 'registered',
      })),
    },
  };
}

function setup(type: 'pool' | 'single_elim', fought: number) {
  const generated = generatePoolsDouble();
  const bracket = generateBracketDouble();
  const [tables, stamp] = withStampedRules(tablesOf(type, fought));
  const supabase = mockSupabase(tables, { ...stamp, ...generated.answers, ...bracket.answers });
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    orgs as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    frozen as never,
  );
  /** The phases the door deletes: by a delete, or in the one write of the Pools or the bracket. */
  const deleted = () => [
    ...writesTo(supabase, 'phases')
      .filter((write) => write.op === 'delete')
      .map((write) => scopedTo(write, 'id')),
    ...[...generated.calls, ...bracket.calls].map((call) => [call.p_replaces, call.p_discard]),
  ];
  return { service, deleted, writes: supabase.writes };
}

type Door = (service: PhasesService, confirmed: number | undefined) => Promise<unknown>;
/** What a door that deletes in its one write is told: the phase, and the count of its fought bouts. */
type InOneWrite = boolean;
const DOORS: Array<[string, 'pool' | 'single_elim', InOneWrite, Door]> = [
  [
    'a forced "generate Pools again"',
    'pool',
    true,
    (service, confirmed) =>
      service.generatePools('tournament-1', { discardScoredResults: confirmed }, true, OWNER),
  ],
  [
    '"Regenerate bracket"',
    'single_elim',
    true,
    (service, confirmed) =>
      service.generateBracket(
        'tournament-1',
        { phaseType: 'single_elim', discardScoredResults: confirmed } as never,
        true,
        OWNER,
      ),
  ],
  [
    '"Delete bracket"',
    'single_elim',
    false,
    (service, confirmed) => service.deleteBracketPhase('phase-1', OWNER, confirmed),
  ],
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe.each(DOORS)(
  '%s and the count of the yes (ruling 288)',
  (_door, type, inOneWrite, door) => {
    it('a yes that named 1 is refused when 2 are fought, with the new count', async () => {
      const { service, deleted, writes } = setup(type, 2);

      const thrown = await door(service, 1).then(
        () => null,
        (cause: unknown) => cause,
      );

      expect(thrown).toBeInstanceOf(ConflictException);
      expect((thrown as ConflictException).getResponse()).toMatchObject({
        code: 'scored_bouts_would_be_discarded',
        scoredMatches: 2,
      });
      expect([...writes, ...deleted()]).toEqual([]);
      expect(orgs.assertOrgRole).not.toHaveBeenCalledWith('org-1', OWNER, 'owner');
    });

    it('a yes that named 2 passes when 2 are fought', async () => {
      const { service, deleted } = setup(type, 2);

      // What follows the delete (a new generation) is not this test's subject.
      await door(service, 2).catch(() => undefined);

      expect(orgs.assertOrgRole).toHaveBeenCalledWith('org-1', OWNER, 'owner');
      // A generation hands the count on: its write counts again under its locks.
      expect(deleted()).toEqual([inOneWrite ? ['phase-1', 2] : 'phase-1']);
    });

    // Both bouts were reset while she read: nothing fought is lost, so no owner is asked for.
    it('a yes that named 2 passes when 0 are fought, and the write is told 0, not 2', async () => {
      const { service, deleted } = setup(type, 0);

      await door(service, 2).catch(() => undefined);

      expect(orgs.assertOrgRole).not.toHaveBeenCalledWith('org-1', OWNER, 'owner');
      // Told 2, the write would count 0 and refuse.
      expect(deleted()).toEqual([inOneWrite ? ['phase-1', 0] : 'phase-1']);
    });

    // A bout was reset while she read. The count is exact: were "at least" enough,
    // one large number would be a yes to everything.
    it('a yes that named 2 is refused when 1 is fought, with the count', async () => {
      const { service, deleted, writes } = setup(type, 1);

      const thrown = await door(service, 2).then(
        () => null,
        (cause: unknown) => cause,
      );

      expect((thrown as ConflictException).getResponse()).toMatchObject({
        code: 'scored_bouts_would_be_discarded',
        scoredMatches: 1,
      });
      expect([...writes, ...deleted()]).toEqual([]);
    });
  },
);
