import { describe, expect, it } from 'vitest';
import {
  refereeNamesOnly,
  resolveMatchReferees,
  type MatchRefereeTarget,
  winningAssignmentRows,
  type RefereeAssignmentRow,
} from './resolve-match-referees';

const target: MatchRefereeTarget = { matchId: 'm1', poolId: 'p1', liceId: 'l1' };

const row = (over: Partial<RefereeAssignmentRow>): RefereeAssignmentRow => ({
  scopeType: 'match',
  matchId: null,
  poolId: null,
  liceId: null,
  name: 'Ref',
  role: null,
  roleLabel: null,
  roleColor: 'slate',
  status: 'assigned',
  ...over,
});

const names = (rows: RefereeAssignmentRow[], t: MatchRefereeTarget = target) =>
  resolveMatchReferees(rows, t).map((r) => r.name);

describe('resolveMatchReferees', () => {
  it('returns [] when nothing covers the match', () => {
    expect(resolveMatchReferees([], target)).toEqual([]);
    expect(names([row({ scopeType: 'pool', poolId: 'OTHER', name: 'X' })])).toEqual([]);
  });

  it('prefers a match-scope assignment over pool/lice', () => {
    const rows = [
      row({ scopeType: 'lice', liceId: 'l1', name: 'Lice Ref' }),
      row({ scopeType: 'pool', poolId: 'p1', name: 'Pool Ref' }),
      row({ scopeType: 'match', matchId: 'm1', name: 'Match Ref' }),
    ];
    expect(names(rows)).toEqual(['Match Ref']);
  });

  it('falls back to the pool-scope assignment when there is no match one', () => {
    const rows = [
      row({ scopeType: 'lice', liceId: 'l1', name: 'Lice Ref' }),
      row({ scopeType: 'pool', poolId: 'p1', name: 'Pool Ref' }),
    ];
    expect(names(rows)).toEqual(['Pool Ref']);
  });

  it('uses the lice-scope assignment as a last resort', () => {
    expect(names([row({ scopeType: 'lice', liceId: 'l1', name: 'Lice Ref' })])).toEqual([
      'Lice Ref',
    ]);
  });

  it('returns every referee of the winning tier, deduped + non-empty', () => {
    const rows = [
      row({ scopeType: 'match', matchId: 'm1', name: 'Head', role: 'arbitre_declarant' }),
      row({ scopeType: 'match', matchId: 'm1', name: 'Assessor', role: 'arbitre_assesseur' }),
      row({ scopeType: 'match', matchId: 'm1', name: 'Head', role: 'arbitre_declarant' }), // dup
      row({ scopeType: 'match', matchId: 'm1', name: '  ' }), // empty
    ];
    expect(names(rows)).toEqual(['Head', 'Assessor']);
  });

  it('keeps one person twice when they hold two roles on the same match', () => {
    // Deduping by name alone would silently drop the second role — a screen
    // that looks correct while under-reporting who is officiating.
    const rows = [
      row({ scopeType: 'match', matchId: 'm1', name: 'Marc Lefevre', role: 'arbitre_declarant' }),
      row({ scopeType: 'match', matchId: 'm1', name: 'Marc Lefevre', role: 'arbitre_table' }),
    ];
    expect(resolveMatchReferees(rows, target)).toEqual([
      {
        name: 'Marc Lefevre',
        role: 'arbitre_declarant',
        roleLabel: null,
        roleColor: 'slate',
        status: 'assigned',
      },
      {
        name: 'Marc Lefevre',
        role: 'arbitre_table',
        roleLabel: null,
        roleColor: 'slate',
        status: 'assigned',
      },
    ]);
  });

  it('carries the role label, colour and status through to the caller', () => {
    const rows = [
      row({
        scopeType: 'match',
        matchId: 'm1',
        name: 'Marc Lefevre',
        role: 'arbitre_declarant',
        roleLabel: 'Déclarant',
        roleColor: 'orange',
        status: 'confirmed',
      }),
    ];
    expect(resolveMatchReferees(rows, target)).toEqual([
      {
        name: 'Marc Lefevre',
        role: 'arbitre_declarant',
        roleLabel: 'Déclarant',
        roleColor: 'orange',
        status: 'confirmed',
      },
    ]);
  });

  it('picks the tier role by role: one bout row leaves the rest of the Pool crew (1064)', () => {
    // Paul (director), Anna and Léo are on Pool p1; Marc takes the director's place on bout m1.
    const rows = [
      row({ scopeType: 'pool', poolId: 'p1', name: 'Paul', role: 'arbitre_declarant' }),
      row({ scopeType: 'pool', poolId: 'p1', name: 'Anna', role: 'arbitre_assesseur' }),
      row({ scopeType: 'pool', poolId: 'p1', name: 'Léo', role: 'arbitre_table' }),
      row({ scopeType: 'match', matchId: 'm1', name: 'Marc', role: 'arbitre_declarant' }),
    ];
    expect(names(rows)).toEqual(['Anna', 'Léo', 'Marc']);
    expect(names(rows, { ...target, matchId: 'm2' })).toEqual(['Paul', 'Anna', 'Léo']);
  });

  it('keeps two people who hold one role in one tier: two assessors are two referees', () => {
    const two = (scope: Partial<RefereeAssignmentRow>) => [
      row({ ...scope, name: 'Anna', role: 'arbitre_assesseur' }),
      row({ ...scope, name: 'Léo', role: 'arbitre_assesseur' }),
    ];
    expect(names(two({ scopeType: 'pool', poolId: 'p1' }))).toEqual(['Anna', 'Léo']);
    expect(names(two({ scopeType: 'match', matchId: 'm1' }))).toEqual(['Anna', 'Léo']);
  });

  it('skips pool/lice tiers when the target has no pool/lice', () => {
    const rows = [
      row({ scopeType: 'pool', poolId: 'p1', name: 'Pool Ref' }),
      row({ scopeType: 'lice', liceId: 'l1', name: 'Lice Ref' }),
    ];
    expect(names(rows, { matchId: 'm1', poolId: null, liceId: null })).toEqual([]);
  });
});

describe('winningAssignmentRows', () => {
  type Held = RefereeAssignmentRow & { personId: string };
  const held = (over: Partial<Held>): Held => ({ ...row({}), personId: 'p', ...over });
  const people = (rows: Held[], t: MatchRefereeTarget = target) =>
    winningAssignmentRows(rows, t).map((r) => r.personId);

  it('each role takes its own nearest tier, and the extra field is kept', () => {
    const rows = [
      held({ scopeType: 'lice', liceId: 'l1', role: 'c', personId: 'lice-c' }),
      held({ scopeType: 'lice', liceId: 'l1', role: 'b', personId: 'lice-b' }),
      held({ scopeType: 'pool', poolId: 'p1', role: 'a', personId: 'pool-a' }),
      held({ scopeType: 'pool', poolId: 'p1', role: 'b', personId: 'pool-b' }),
      held({ scopeType: 'match', matchId: 'm1', role: 'a', personId: 'bout-a' }),
    ];
    expect(people(rows)).toEqual(['lice-c', 'pool-b', 'bout-a']);
  });

  it('pool tier when no match row', () => {
    const rows = [
      held({ scopeType: 'lice', liceId: 'l1', personId: 'lice' }),
      held({ scopeType: 'pool', poolId: 'p1', personId: 'pool' }),
      held({ scopeType: 'match', matchId: 'OTHER', personId: 'elsewhere' }),
    ];
    expect(people(rows)).toEqual(['pool']);
  });

  it('lice tier last', () => {
    expect(people([held({ scopeType: 'lice', liceId: 'l1', personId: 'lice' })])).toEqual(['lice']);
  });

  it('none when nothing covers the target', () => {
    const rows = [held({ scopeType: 'pool', poolId: 'OTHER' })];
    expect(people(rows)).toEqual([]);
    expect(people(rows, { matchId: 'm1', poolId: null, liceId: null })).toEqual([]);
  });
});

// The public GET /matches/:id/summary ships `referees: string[]`, which the
// public match page renders as `referees.join(', ')`. These pin that contract.
describe('refereeNamesOnly', () => {
  it('collapses one person holding two roles back to a single name', () => {
    // Without this the public page would read "Marc Lefevre, Marc Lefevre".
    const rows = [
      row({ scopeType: 'match', matchId: 'm1', name: 'Marc Lefevre', role: 'arbitre_declarant' }),
      row({ scopeType: 'match', matchId: 'm1', name: 'Marc Lefevre', role: 'arbitre_table' }),
    ];
    expect(refereeNamesOnly(resolveMatchReferees(rows, target))).toEqual(['Marc Lefevre']);
  });

  it('preserves first-occurrence order, as the old name-keyed dedupe did', () => {
    const rows = [
      row({ scopeType: 'match', matchId: 'm1', name: 'Head', role: 'arbitre_declarant' }),
      row({ scopeType: 'match', matchId: 'm1', name: 'Assessor', role: 'arbitre_assesseur' }),
      row({ scopeType: 'match', matchId: 'm1', name: 'Head', role: 'arbitre_table' }),
    ];
    expect(refereeNamesOnly(resolveMatchReferees(rows, target))).toEqual(['Head', 'Assessor']);
  });

  it('is empty for an empty resolution', () => {
    expect(refereeNamesOnly([])).toEqual([]);
  });
});
