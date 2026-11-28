/**
 * The live half of hard rule 8 for a team side (slice 1c-2a, ADR-016): a team side fights with
 * every named member, a Reserve too (ruling 1106). A side's key is the Registration's id or the
 * team's id (`sideKey`); the members come from the payload's `teamMembers`, by Global Person.
 */
import { describe, expect, it } from 'vitest';
import { build, codesOf, denisIs, match, onBout } from './referee-conflict-rows.fixtures';

const LYON = 'team-lyon';
const member = (personId: string, teamId = LYON) => ({ teamId, personId, personName: personId });

describe('buildRefereeConflictRows — a team side', () => {
  it('flags a referee booked during their own team bout', () => {
    const rows = build({
      matches: [
        match({ id: 'A', redSideId: LYON, blueSideId: 'team-paris' }),
        match({ id: 'B', scheduledAt: '2026-06-13T13:02:00Z' }),
      ],
      assignments: [onBout('B')],
      registrations: [],
      teamMembers: [member('gp-denis')],
    });
    expect(codesOf(rows)).toEqual([['fights_overlap']]);
  });

  it('sees a Reserve: they fight the whole team bout', () => {
    // Denis is the third name of the team's list, with no Slot number in the payload.
    const rows = build({
      matches: [
        match({ id: 'A', redSideId: 'team-paris', blueSideId: LYON }),
        match({ id: 'B', scheduledAt: '2026-06-13T13:02:00Z' }),
      ],
      assignments: [onBout('B')],
      registrations: [],
      teamMembers: [member('gp-ann'), member('gp-bruno'), member('gp-denis')],
    });
    expect(codesOf(rows)).toEqual([['fights_overlap']]);
  });

  it('refereeing their own team bout is reported', () => {
    const rows = build({
      matches: [match({ id: 'A', redSideId: LYON, blueSideId: 'team-paris' })],
      assignments: [onBout('A')],
      registrations: [],
      teamMembers: [member('gp-denis')],
    });
    expect(codesOf(rows)).toEqual([['own_match']]);
  });

  it('says nothing for a referee who is on no team of the bout', () => {
    const rows = build({
      matches: [
        match({ id: 'A', redSideId: LYON, blueSideId: 'team-paris' }),
        match({ id: 'B', scheduledAt: '2026-06-13T13:02:00Z' }),
      ],
      assignments: [onBout('B')],
      registrations: [],
      teamMembers: [member('gp-ann'), member('gp-denis', 'team-other')],
    });
    expect(rows).toEqual([]);
  });

  it('still sees a Fighter side beside a team side', () => {
    const rows = build({
      matches: [
        match({ id: 'A', redSideId: 'reg-denis', blueSideId: LYON }),
        match({ id: 'B', scheduledAt: '2026-06-13T13:02:00Z' }),
      ],
      assignments: [onBout('B')],
      registrations: [denisIs('reg-denis')],
      teamMembers: [member('gp-ann')],
    });
    expect(codesOf(rows)).toEqual([['fights_overlap']]);
  });

  /** A member with no Global Person is not in the payload; two blanks would be one person. */
  it('never matches strangers on an empty person id', () => {
    const rows = build({
      matches: [
        match({ id: 'A', redSideId: LYON, blueSideId: 'team-paris' }),
        match({ id: 'B', scheduledAt: '2026-06-13T13:02:00Z' }),
      ],
      assignments: [onBout('B', { personId: '' })],
      registrations: [],
      teamMembers: [member('')],
    });
    expect(rows).toEqual([]);
  });

  it('judges a team Pool as the hull of its bouts, per member', () => {
    const rows = build({
      matches: [
        match({
          id: 'P1',
          poolId: 'pool-1',
          poolName: 'A',
          redSideId: LYON,
          blueSideId: 'team-paris',
          scheduledAt: '2026-06-13T13:00:00Z',
        }),
        match({
          id: 'P2',
          poolId: 'pool-1',
          poolName: 'A',
          redSideId: 'team-paris',
          blueSideId: 'team-nice',
          scheduledAt: '2026-06-13T13:10:00Z',
        }),
        match({ id: 'X', poolId: 'pool-2', poolName: 'B', scheduledAt: '2026-06-13T13:03:00Z' }),
      ],
      assignments: [onBout('X')],
      registrations: [],
      teamMembers: [member('gp-denis')],
    });
    expect(codesOf(rows).flat()).toContain('fights_overlap');
  });
});
