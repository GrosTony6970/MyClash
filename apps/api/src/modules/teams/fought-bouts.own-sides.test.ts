import { describe, expect, it } from 'vitest';
import { memberBoutKept, ownSidesOf } from './fought-bouts';

/**
 * Her sides of one bout. The story: Chloé fights `m-am` for Lyon, moves to Paris at noon, and
 * fights `m-pm` for Paris; she also fights alone, by her Registration.
 */
const LYON = 'team-lyon';
const PARIS = 'team-paris';
const ROME = 'team-rome';

describe('ownSidesOf, memberBoutKept: her sides of one bout', () => {
  const entries = {
    registrationIds: ['reg-chloe'],
    liveTeamIds: [PARIS],
    foughtTeams: new Map([
      ['m-am', LYON],
      ['m-pm', PARIS],
    ]),
  };
  const row = (id: string, status: string, red = LYON, blue = PARIS) => ({
    id,
    status,
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: red,
    blue_team_id: blue,
  });

  it('is the team she fought a finished bout for, and her live teams in any other', () => {
    const sides = (id: string, status: string) => [...ownSidesOf(row(id, status), entries)];
    expect(sides('m-am', 'completed')).toEqual(['reg-chloe', LYON]);
    expect(sides('m-pm', 'completed')).toEqual(['reg-chloe', PARIS]);
    expect(sides('m-other', 'completed')).toEqual(['reg-chloe']);
    for (const status of ['scheduled', 'running', 'paused', 'voided']) {
      expect(sides('m-am', status), status).toEqual(['reg-chloe', PARIS]);
    }
  });

  it('keeps a bout one of her sides is in', () => {
    const kept = (bout: Record<string, unknown>) => memberBoutKept(bout, ownSidesOf(bout, entries));
    expect(kept(row('m-am', 'completed'))).toBe(true);
    expect(kept(row('m-other', 'completed'))).toBe(false);
    expect(kept(row('m-next', 'scheduled'))).toBe(true);
    expect(kept(row('m-next', 'scheduled', LYON, ROME))).toBe(false);
    const alone = { red_registration_id: 'reg-x', blue_registration_id: 'reg-chloe' };
    expect(kept({ id: 'm-alone', status: 'completed', ...alone })).toBe(true);
    // An empty side is nobody's.
    expect(kept({ id: 'm-bye', status: 'scheduled', red_team_id: null, blue_team_id: ROME })).toBe(
      false,
    );
  });
});
