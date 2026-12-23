/**
 * A League takes individual Tournaments only: League points belong to persons (rulings 729, 981).
 *
 * The story: Lyon's Spring Cup holds "Longsword Open" (individual), "Sabre Open" (individual) and
 * "Team Longsword" (a team Tournament). The French League links the Event. Each League door refuses
 * the team Tournament with the 409 `team_tournament_league` before it writes; the database refuses
 * it too (0288), and a write that loses that race answers the same 409, not a raw 400.
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import { LeaguesService } from './leagues.service';

const EVENT = { organization_id: 'org-lyon', event_kind: 'standard', status: 'published' };
const TOURNAMENTS = [
  { id: 't-long', name: 'Longsword Open', entrant_kind: 'individual', event_id: 'e-spring' },
  { id: 't-team', name: 'Team Longsword', entrant_kind: 'team', event_id: 'e-spring' },
  { id: 't-sabre', name: 'Sabre Open', entrant_kind: 'individual', event_id: 'e-spring' },
].map((row) => ({ ...row, events: EVENT }));

// 0288's trigger, as PostgREST passes it on: a write that lost the race with a switch to team.
const TRIGGER_REFUSAL = {
  data: null,
  error: {
    code: '23514',
    message:
      'league_link_individual_only: a League takes individual Tournaments only, and Tournament t-long is a team one',
  },
};

const linkOf = (tournamentId: string, status: string) => ({
  id: 'link-1',
  league_id: 'league-fr',
  tournament_id: tournamentId,
  status,
});

function harness(
  links: ChainResult | ChainResult[] = { data: { id: 'link-1' }, error: null },
  tournaments: Array<Record<string, unknown>> = TOURNAMENTS,
) {
  const db = mockSupabase({
    // A platform admin manages every League: the League door's own bar is not this file's story.
    platform_roles: { data: { role: 'platform_admin' }, error: null },
    tournaments: { rows: tournaments },
    league_groups: { rows: [] },
    league_tournament_links: links,
    league_organization_roles: { data: null, error: null },
  });
  const assertOrgRole = vi.fn().mockResolvedValue(undefined);
  const service = new LeaguesService(db as never, { assertOrgRole } as never, {} as never);
  return { db, service };
}

/** The 409 a door answered, or a failure naming what it did instead. */
async function refusalOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!error) throw new Error('the door was not refused');
  return error as ConflictException;
}

function expectTeamLeagueRefusal(error: ConflictException) {
  expect(error).toBeInstanceOf(ConflictException);
  expect(error.getResponse()).toMatchObject({ reason: 'team_tournament_league' });
}

/** Any other refusal the database names: our 400 `database_refused`, never the database's text. */
function expectDatabaseRefusal(error: unknown) {
  expect(error).toBeInstanceOf(BadRequestException);
  expect((error as BadRequestException).getResponse()).toEqual({
    code: 'database_refused',
    message: 'The database refused this request.',
  });
}

describe('the organiser asks the League to take a Tournament', () => {
  it('refuses the team Tournament before the write', async () => {
    const { db, service } = harness();

    expectTeamLeagueRefusal(
      await refusalOf(service.requestTournamentLink('league-fr', 't-team', 'u-lyon')),
    );
    expect(writesTo(db, 'league_tournament_links')).toEqual([]);
  });

  it('sends the request for an individual Tournament', async () => {
    const { db, service } = harness();

    await service.requestTournamentLink('league-fr', 't-long', 'u-lyon');

    expect(selectsFor(db.from, 'tournaments')).toEqual([
      '*, events(organization_id, event_kind, status)',
    ]);
    expect(writesTo(db, 'league_tournament_links')[0]?.row).toMatchObject({
      tournament_id: 't-long',
      status: 'requested',
    });
  });

  // The row is one per League and Tournament, so a second request finds the first one's date: the
  // Review queue and the ops dashboard would say it waited since then (operator ruling 1616).
  it('starts a new wait each time it is asked', async () => {
    const { db, service } = harness();

    await service.requestTournamentLink('league-fr', 't-long', 'u-lyon');

    const row = writesTo(db, 'league_tournament_links')[0]?.row as Record<string, unknown>;
    expect(row['created_at']).toEqual(expect.any(String));
    expect(row['created_at']).toBe(row['updated_at']);
  });

  it('answers the named 409 when the database refuses the request', async () => {
    const { service } = harness(TRIGGER_REFUSAL);

    expectTeamLeagueRefusal(
      await refusalOf(service.requestTournamentLink('league-fr', 't-long', 'u-lyon')),
    );
  });
});

describe('the League manager links a Tournament directly', () => {
  it('refuses the team Tournament before the write', async () => {
    const { db, service } = harness();

    expectTeamLeagueRefusal(
      await refusalOf(service.addTournamentLink('league-fr', 't-team', 'u-league', null)),
    );
    expect(writesTo(db, 'league_tournament_links')).toEqual([]);
  });

  it('links an individual Tournament, reading its kind only', async () => {
    const { db, service } = harness();

    await service.addTournamentLink('league-fr', 't-long', 'u-league', null);

    expect(selectsFor(db.from, 'tournaments')).toEqual(['entrant_kind']);
    expect(writesTo(db, 'league_tournament_links')[0]?.row).toMatchObject({
      tournament_id: 't-long',
      status: 'approved',
    });
  });

  it('answers 404 for a Tournament that does not exist', async () => {
    const { db, service } = harness();

    await expect(
      service.addTournamentLink('league-fr', 't-gone', 'u-league', null),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(writesTo(db, 'league_tournament_links')).toEqual([]);
  });

  it('answers the named 409 when the database refuses the link', async () => {
    const { service } = harness(TRIGGER_REFUSAL);

    expectTeamLeagueRefusal(
      await refusalOf(service.addTournamentLink('league-fr', 't-long', 'u-league', null)),
    );
  });
});

describe('the League manager approves a link again', () => {
  // The link was rejected, so it was not live; the organiser switched the Tournament to team
  // (0288 lets that through); now the old link is approved again.
  it('refuses the approval of a link to a team Tournament before the write', async () => {
    const { db, service } = harness({ data: linkOf('t-team', 'rejected'), error: null });

    expectTeamLeagueRefusal(
      await refusalOf(service.reviewTournamentLink('link-1', { status: 'approved' }, 'u-league')),
    );
    expect(selectsFor(db.from, 'tournaments')).toEqual(['entrant_kind']);
    expect(writesTo(db, 'league_tournament_links')).toEqual([]);
  });

  it('moves that link to another group without reading the kind: only an approval makes it live', async () => {
    const { db, service } = harness({ data: linkOf('t-team', 'rejected'), error: null });

    await service.reviewTournamentLink('link-1', { groupId: null }, 'u-league');

    expect(selectsFor(db.from, 'tournaments')).toEqual([]);
    expect(writesTo(db, 'league_tournament_links')).toHaveLength(1);
  });

  it('approves a link to an individual Tournament', async () => {
    const { db, service } = harness({ data: linkOf('t-long', 'requested'), error: null });

    await service.reviewTournamentLink('link-1', { status: 'approved' }, 'u-league');

    expect(writesTo(db, 'league_tournament_links')[0]?.row).toMatchObject({ status: 'approved' });
  });

  it('answers the named 409 when the database refuses the approval', async () => {
    const { service } = harness([
      { data: linkOf('t-long', 'rejected'), error: null },
      TRIGGER_REFUSAL,
    ]);

    expectTeamLeagueRefusal(
      await refusalOf(service.reviewTournamentLink('link-1', { status: 'approved' }, 'u-league')),
    );
  });
});

/**
 * A link write the database fails for another reason: the 409 above is the only one named. A
 * refusal it names (a missing group, 23503) is our 400 `database_refused`; a fault with no code
 * (the connection dropped) is our own words, a 500. Neither carries the database's text.
 */
describe('a link write the database fails for another reason', () => {
  const FK_REFUSAL = { data: null, error: { code: '23503', message: 'league_groups fkey' } };
  const FAULT = { data: null, error: { message: 'connection reset' } };

  beforeEach(quietFailedCalls);

  const doors = [
    [
      'the organiser asks',
      (failed: ChainResult) => harness(failed),
      (s: LeaguesService) => s.requestTournamentLink('league-fr', 't-long', 'u-lyon'),
    ],
    [
      'the manager links',
      (failed: ChainResult) => harness(failed),
      (s: LeaguesService) => s.addTournamentLink('league-fr', 't-long', 'u-league', null),
    ],
    [
      'the manager approves a link',
      (failed: ChainResult) =>
        harness([{ data: linkOf('t-long', 'requested'), error: null }, failed]),
      (s: LeaguesService) => s.reviewTournamentLink('link-1', { status: 'approved' }, 'u-league'),
    ],
  ] as const;

  it.each(doors)('%s: a refusal is the 400 database_refused', async (_story, build, door) => {
    const { service } = build(FK_REFUSAL);

    expectDatabaseRefusal(await refusalOf(door(service)));
  });

  it.each(doors)('%s: a fault is our own words', async (_story, build, door) => {
    const { service } = build(FAULT);

    const error = await refusalOf(door(service));
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as unknown as Error).message).toBe(
      'the write of league_tournament_links: no code',
    );
  });
});

/**
 * A Tournament row with no kind (a read whose select left the column out) must not pass for an
 * individual one: each door throws (`storedKind`) and writes nothing, as the rest of the slice does.
 */
describe('a Tournament whose kind was not read', () => {
  const NO_KIND = { id: 't-blank', name: 'Blank', event_id: 'e-spring', events: EVENT };

  const harnessWithoutKind = (links?: ChainResult) => harness(links, [NO_KIND]);

  it.each([
    [
      'the organiser asks',
      (s: LeaguesService) => s.requestTournamentLink('league-fr', 't-blank', 'u'),
    ],
    [
      'the manager links',
      (s: LeaguesService) => s.addTournamentLink('league-fr', 't-blank', 'u', null),
    ],
    [
      'the manager links the Event',
      (s: LeaguesService) => s.addEventTournamentLinks('league-fr', 'e-spring', 'u'),
    ],
  ] as const)('%s: throws, and writes no link', async (_story, door) => {
    const { db, service } = harnessWithoutKind();

    await expect(door(service)).rejects.toThrow("The Tournament's kind was not read");
    expect(writesTo(db, 'league_tournament_links')).toEqual([]);
  });

  it('the manager approves a link again: throws, and writes nothing', async () => {
    const { db, service } = harnessWithoutKind({
      data: linkOf('t-blank', 'rejected'),
      error: null,
    });

    await expect(
      service.reviewTournamentLink('link-1', { status: 'approved' }, 'u-league'),
    ).rejects.toThrow("The Tournament's kind was not read");
    expect(writesTo(db, 'league_tournament_links')).toEqual([]);
  });
});

describe('the League manager links the whole Event', () => {
  it('links the individual Tournaments, skips the team one and names it', async () => {
    const { db, service } = harness();

    const answer = await service.addEventTournamentLinks('league-fr', 'e-spring', 'u-league');

    // The Event's list, then each linked Tournament's kind at the door.
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      'id, name, entrant_kind',
      'entrant_kind',
      'entrant_kind',
    ]);
    expect(writesTo(db, 'league_tournament_links').map((w) => w.row)).toMatchObject([
      { tournament_id: 't-long' },
      { tournament_id: 't-sabre' },
    ]);
    expect(answer).toEqual({ skipped: [{ id: 't-team', name: 'Team Longsword' }] });
  });
});

/**
 * The race: Léa links the whole Event while Marc switches the empty "Sabre Open" to team. The
 * Event's list still says individual; Sabre's own door then refuses the link. Sabre is skipped and
 * "Rapier Open", after it, is still linked.
 */
describe('a Tournament of the Event turns team while the Event is linked', () => {
  const LISTED = [
    { id: 't-long', name: 'Longsword Open', entrant_kind: 'individual' },
    { id: 't-sabre', name: 'Sabre Open', entrant_kind: 'individual' },
    { id: 't-rapier', name: 'Rapier Open', entrant_kind: 'individual' },
  ];
  const OK = { data: { id: 'link-1' }, error: null };
  const kind = (entrant_kind: string) => ({ data: { entrant_kind }, error: null });

  function raceHarness(links: ChainResult[], kinds: ChainResult[]) {
    const db = mockSupabase({
      platform_roles: { data: { role: 'platform_admin' }, error: null },
      tournaments: [{ data: LISTED, error: null }, ...kinds],
      league_groups: { rows: [] },
      league_tournament_links: links,
      league_organization_roles: { data: null, error: null },
    });
    const service = new LeaguesService(
      db as never,
      { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
      {} as never,
    );
    return { db, service };
  }

  it.each([
    [
      'the database refuses its link (0288)',
      [OK, TRIGGER_REFUSAL, OK],
      [kind('individual'), kind('individual'), kind('individual')],
      ['t-long', 't-sabre', 't-rapier'],
    ],
    [
      'its door reads it as team',
      [OK, OK],
      [kind('individual'), kind('team'), kind('individual')],
      ['t-long', 't-rapier'],
    ],
  ] as const)(
    'when %s: skips it, names it, and links the next one',
    async (_story, links, kinds, written) => {
      const { db, service } = raceHarness([...links], [...kinds]);

      const answer = await service.addEventTournamentLinks('league-fr', 'e-spring', 'u-league');

      expect(selectsFor(db.from, 'tournaments')).toEqual([
        'id, name, entrant_kind',
        'entrant_kind',
        'entrant_kind',
        'entrant_kind',
      ]);
      expect(writesTo(db, 'league_tournament_links').map((w) => w.row)).toMatchObject(
        written.map((id) => ({ tournament_id: id })),
      );
      expect(answer).toEqual({ skipped: [{ id: 't-sabre', name: 'Sabre Open' }] });
    },
  );

  it('any other refusal still stops the loop', async () => {
    quietFailedCalls();
    const failed = { data: null, error: { code: '23503', message: 'foreign key' } };
    const { db, service } = raceHarness(
      [OK, failed, OK],
      [kind('individual'), kind('individual'), kind('individual')],
    );

    const error = await refusalOf(
      service.addEventTournamentLinks('league-fr', 'e-spring', 'u-league'),
    );
    expectDatabaseRefusal(error);
    expect(writesTo(db, 'league_tournament_links')).toHaveLength(2);
  });
});
