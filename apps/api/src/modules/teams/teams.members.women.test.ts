/**
 * The members write judges the women rule (slice 7b, Calls 54 and 55; rulings 1219, 1224, 1319).
 * The real `replaceMembers` over the seeded rows of `teams.members.composition.fixtures.ts`.
 *
 * The story: Marc's team Tournament holds "women on the seats, at least 1". Nantes names three men;
 * Paris names Paul, Rose and Zoé, whose entry says nothing and is claimed by her own account.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../common/testing/supabase-chain';
import { GENDER_SELECT } from './composition/gender-facts';
import {
  asRead,
  bodyOf,
  EV,
  NANTES,
  P,
  PARIS,
  rejectionOf,
  rosterKeyOfBody,
  setup,
  shown,
  T,
  USER,
  type RosterBody,
  type World,
} from './teams.members.composition.fixtures';

const WOMEN_1 = { kind: 'women', min: 1 };
const PERSON_SELECT = 'id, club_id, hema_ratings_id, global_persons(hema_ratings_id)';
const CLUB_SELECT = 'id, club_id';
const ZOE_ACCOUNT = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f';
const MAN = { gender_category: 'man' };

function save(world: World, team: string, body: RosterBody) {
  const { db, teams } = setup(world);
  return { db, saved: teams.replaceMembers(T, team, asRead(world, team, body), USER) };
}
const argsOf = (db: ReturnType<typeof setup>['db']) => db.rpc.mock.calls[0]?.[1];

const NANTES_MEN: World = {
  tournament: { team_rules: [WOMEN_1] },
  teams: [{ id: NANTES, size: 3, seats: [] }],
  people: { hugo: MAN, ines: MAN, farid: MAN },
};
const NANTES_BODY = bodyOf(3, ['hugo', 'ines', 'farid']);

/** Paris: Paul and Rose men; Zoé's entry says nothing. */
const paris = (zoe: Record<string, unknown> = {}): World => ({
  tournament: { team_rules: [WOMEN_1] },
  teams: [{ id: PARIS, size: 3, seats: [] }],
  people: { paul: MAN, rose: MAN, zoe },
});
const PARIS_BODY = bodyOf(3, ['paul', 'rose', 'zoe']);
/** Zoé's entry claimed by her account, linked to her profile, which says `gender`. */
const claimedProfile = (gender: string) => ({
  claimed_by_user_id: ZOE_ACCOUNT,
  global_persons: { gender_category: gender, claimed_by_user_id: ZOE_ACCOUNT },
});

describe('the gender read at a save (Call 55)', () => {
  it('a women rule: one read of the Slot holders sent, never the Reserve, within the Event', async () => {
    // Victor a Reserve: the judge never reads his gender, so neither read asks for it.
    const { db, saved } = save(paris(), PARIS, bodyOf(3, ['paul', 'rose', 'zoe'], ['victor']));
    await saved;
    const sent = [P.paul, P.rose, P.zoe];
    // The check's read, then the answer's paged read (a page of rows, then the empty page).
    expect(selectsFor(db.from, 'persons')).toEqual([GENDER_SELECT, GENDER_SELECT, GENDER_SELECT]);
    expect(filtersFor(db.from, 'persons', 'in')).toEqual([
      ['id', sent],
      ['id', sent],
      ['id', sent],
    ]);
    expect(filtersFor(db.from, 'persons', 'eq')).toEqual([['event_id', EV]]);
  });

  it('a Club rule only: the Persons and their Clubs, never a gender (the anti-goal)', async () => {
    const world = { ...paris(), tournament: { team_rules: [{ kind: 'club_same', min: 1 }] } };
    const { db, saved } = save(world, PARIS, PARIS_BODY);
    await saved;
    expect(selectsFor(db.from, 'persons')).toEqual([PERSON_SELECT, CLUB_SELECT, CLUB_SELECT]);
    // Every read, counted by table: a gender read through another table would add one. Sorted:
    // the order of 7a's reads is not the contract (review B7, m1).
    // The list holds every table the save reads, once per read, and is compared sorted.
    expect(queriedTables(db.from).sort()).toEqual([
      'matches',
      'persons',
      'persons',
      'persons',
      'team_member_ratings',
      'team_rule_exceptions',
      'team_rule_exceptions',
      'teams',
      'teams',
      'teams',
      'tournaments',
    ]);
  });
});

describe('Nantes names three men under "at least 1 woman"', () => {
  it('409 team_composition, the women finding acceptable, nothing written', async () => {
    const { db, saved } = save(NANTES_MEN, NANTES, NANTES_BODY);
    const error = await rejectionOf(saved);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      reason: 'team_composition',
      findings: [
        {
          kind: 'women',
          status: 'breaks',
          numbers: { count: 0, min: 1 },
          personIds: [],
          reason: null,
          acceptable: true,
          accepted: false,
        },
      ],
    });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('"Save and accept": saved, the acceptance of the women rule rides with it', async () => {
    const { db, saved } = save(NANTES_MEN, NANTES, {
      ...NANTES_BODY,
      accept: [shown('women', { count: 0, min: 1 })],
    });
    expect((await saved).composition?.verdict).toBe('accepted');
    expect(argsOf(db)?.['p_accepts']).toEqual([
      {
        kind: 'women',
        status: 'breaks',
        roster_key: rosterKeyOfBody(NANTES_BODY),
        rule_key: 'women|min=1',
        accepted_by_user_id: USER,
      },
    ]);
  });
});

describe('Paris and Zoé (rulings 1219, 1224, 1319)', () => {
  it('Zoé not known: saved, missing data naming her; a missing never refuses', async () => {
    const { db, saved } = save(paris(), PARIS, PARIS_BODY);
    expect((await saved).composition).toMatchObject({
      verdict: 'missing',
      findings: [
        { kind: 'women', status: 'missing', personIds: [P.zoe], reason: 'gender_unknown' },
      ],
    });
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });

  it('her claimed profile says woman: the check reads it, nothing to accept, and Paris meets', async () => {
    const { db, saved } = save(paris(claimedProfile('woman')), PARIS, {
      ...PARIS_BODY,
      accept: [shown('women', { count: 0, min: 1 })],
    });
    expect((await saved).composition?.verdict).toBe('meets');
    expect(argsOf(db)?.['p_accepts']).toEqual([]);
  });

  it('her claimed profile says man: the check reads it, and the save is refused', async () => {
    const { db, saved } = save(paris(claimedProfile('man')), PARIS, PARIS_BODY);
    expect(await rejectionOf(saved)).toBeInstanceOf(ConflictException);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
