/**
 * The roles the public shows of an Event's people (`publicRolesOf`, the person page and the People
 * search): a live team seat in a Tournament the caller may see makes a "competitor", as an entry
 * does (slice 4 plan, ruling 1246, call 22). Run over seeded tables.
 */
import { describe, expect, it } from 'vitest';
import { THE_PUBLIC } from '../../common/auth/competition-visibility';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { publicRolesOf } from './public-person-roles';

const EVENT = { id: 'e1', status: 'published', organization_id: 'org-a', event_kind: 'standard' };

const seat = (
  personId: string,
  tournamentId: string,
  retired = false,
  out: string | null = null,
) => ({
  id: `s-${personId}-${tournamentId}`,
  person_id: personId,
  team_id: `team-${tournamentId}`,
  tournament_id: tournamentId,
  position: 1,
  retired_at: retired ? '2026-11-01T00:00:00Z' : null,
  teams: { name: 'Lyon', out_status: out },
});

function build() {
  const db = mockSupabase({
    tournaments: {
      rows: [
        { id: 't-team', event_id: 'e1', status: 'published', entrant_kind: 'team' },
        { id: 't-draft-team', event_id: 'e1', status: 'draft', entrant_kind: 'team' },
        { id: 't-long', event_id: 'e1', status: 'published', entrant_kind: 'individual' },
      ],
    },
    registrations: { rows: [] },
    // Chloé fights in the public Team Open; Dana only in the draft one; Rita left Lyon.
    team_slots: {
      rows: [
        seat('p-chloe', 't-team'),
        seat('p-dana', 't-draft-team'),
        seat('p-rita', 't-team', true),
      ],
    },
    event_referees: { rows: [] },
    event_instructors: { rows: [] },
    organization_members: {
      rows: [{ organization_id: 'org-a', user_id: 'u-member', role: 'read_only' }],
    },
    event_staff_accounts: { rows: [] },
  });
  const deps = { supabase: db, orgs: new OrganizationsService(db as never) } as never;
  return { db, deps };
}

const PEOPLE = ['p-chloe', 'p-dana', 'p-rita'].map((id) => ({ id, global_person_id: null }));

describe('publicRolesOf: a team seat is a competitor', () => {
  it('gives Chloé "competitor" for a live seat in a visible team Tournament', async () => {
    const { deps } = build();
    const roles = await publicRolesOf(deps, EVENT, PEOPLE, THE_PUBLIC);
    expect(roles.get('p-chloe')).toEqual(['competitor']);
    // A retired seat is history: no role.
    expect(roles.get('p-rita')).toEqual([]);
  });

  it("gives no role for a draft team Tournament's seat to the public, and one to a club member", async () => {
    const { deps } = build();
    expect((await publicRolesOf(deps, EVENT, PEOPLE, THE_PUBLIC)).get('p-dana')).toEqual([]);
    const member = { userId: 'u-member', staff: null };
    expect((await publicRolesOf(deps, EVENT, PEOPLE, member)).get('p-dana')).toEqual([
      'competitor',
    ]);
  });

  it('reads the seats of the persons it holds, with every column it uses', async () => {
    const { db, deps } = build();
    await publicRolesOf(deps, EVENT, PEOPLE, THE_PUBLIC);
    expect(selectsFor(db.from, 'tournaments')).toEqual(['id, status, entrant_kind']);
    // `liveSeatsOf`'s own read, on each page (a paged read ends on an empty page).
    expect(selectsFor(db.from, 'team_slots')).toEqual(
      Array(2).fill('id, person_id, team_id, tournament_id, position, teams(name, out_status)'),
    );
    expect(filtersFor(db.from, 'team_slots', 'in')[0]).toEqual([
      'person_id',
      ['p-chloe', 'p-dana', 'p-rita'],
    ]);
    expect(filtersFor(db.from, 'team_slots', 'is')[0]).toEqual(['retired_at', null]);
  });

  // Ruling 1367, as a withdrawn Fighter loses the role: Marc took Chloé's team out.
  it("an out team's member is no competitor; no new read", async () => {
    const { deps } = build();
    const lyonOut = [seat('p-chloe', 't-team', false, 'withdrawn')];
    const out = mockSupabase({
      tournaments: {
        rows: [{ id: 't-team', event_id: 'e1', status: 'published', entrant_kind: 'team' }],
      },
      registrations: { rows: [] },
      team_slots: { rows: lyonOut },
      event_referees: { rows: [] },
      event_instructors: { rows: [] },
    });
    const outDeps = { supabase: out, orgs: new OrganizationsService(out as never) } as never;
    // Base: ['competitor'].
    expect((await publicRolesOf(outDeps, EVENT, PEOPLE, THE_PUBLIC)).get('p-chloe')).toEqual([]);
    expect(selectsFor(out.from, 'team_slots')).toEqual(
      Array(2).fill('id, person_id, team_id, tournament_id, position, teams(name, out_status)'),
    );
    // The same seat on a team still in: a competitor.
    expect((await publicRolesOf(deps, EVENT, PEOPLE, THE_PUBLIC)).get('p-chloe')).toEqual([
      'competitor',
    ]);
  });

  it('a failed read of the seats is a fault in our words, never "no role"', async () => {
    quietFailedCalls();
    const { db, deps } = build();
    const failed = failCall(db.from, { table: 'team_slots', verb: 'select' });

    await expect(publicRolesOf(deps, EVENT, PEOPLE, THE_PUBLIC)).rejects.toEqual(
      new OwnWordsError(lostOf('the read of team_slots')),
    );
    expect(failed()).toBe(true);
  });

  it('reads no seat when the caller sees no team Tournament', async () => {
    const solo = mockSupabase({
      tournaments: {
        rows: [{ id: 't-long', event_id: 'e1', status: 'published', entrant_kind: 'individual' }],
      },
      registrations: { rows: [] },
      event_referees: { rows: [] },
      event_instructors: { rows: [] },
    });
    const soloDeps = { supabase: solo, orgs: new OrganizationsService(solo as never) };
    expect(
      (await publicRolesOf(soloDeps as never, EVENT, PEOPLE, THE_PUBLIC)).get('p-chloe'),
    ).toEqual([]);
    expect(selectsFor(solo.from, 'team_slots')).toEqual([]);
  });
});
