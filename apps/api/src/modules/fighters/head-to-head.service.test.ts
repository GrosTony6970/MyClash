import { NotFoundException } from '@nestjs/common';
import type { HeadToHead, HeadToHeadShown } from '@myclash/types/head-to-head';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import {
  bout,
  DUPONT,
  entry,
  HIDDEN,
  MARTIN,
  THIRD,
  type World,
  worldOf,
} from './head-to-head.fixtures';
import { HeadToHeadService } from './head-to-head.service';

/** The reads of head-to-head: whose bouts, and when there is nothing to show (ruling 174). */

afterEach(() => {
  vi.restoreAllMocks();
});

const SIDES =
  'updated_at, red:registrations!matches_red_registration_id_fkey(persons(global_person_id)), blue:registrations!matches_blue_registration_id_fkey(persons(global_person_id))';
const PROFILES = 'id, display_name, deleted_at, merged_into_id, account_deleted_at';
const ENTRIES =
  'id, tournament_id, persons!inner(global_person_id), tournaments(name, weapon, status, events(name, slug, start_date, status, event_kind))';
const BOUTS =
  'id, red_registration_id, blue_registration_id, winner_registration_id, red_score, blue_score, end_reason, started_at, scheduled_at, created_at';

function open(world: World = {}) {
  const db = worldOf(world);
  return { db, service: new HeadToHeadService({ service: db.service } as never) };
}
/** A paged read asks once more, for the page that comes back empty: the same words twice. */
const distinct = <T>(asked: T[]): T[] =>
  [...new Set(asked.map((one) => JSON.stringify(one)))].map((one) => JSON.parse(one) as T);
const shown = (answer: HeadToHead): HeadToHeadShown => {
  if (!answer.shown) throw new Error('nothing to show');
  return answer;
};
const ids = (answer: HeadToHead) => shown(answer).lines.map((line) => line.matchId);

describe('HeadToHeadService.ofBout', () => {
  it('answers the two of a bout, red first, with every read as it is meant', async () => {
    const { db, service } = open({
      // Dupont was at the club's Event without Martin: they cannot have met there, and it is not read.
      entries: [entry('club', DUPONT)],
      bouts: [bout('now', 'fal', DUPONT, MARTIN)],
    });

    const answer = shown(await service.ofBout('now'));

    expect([answer.nameA, answer.nameB]).toEqual(['Dupont', 'Martin']);
    expect(answer.count).toEqual({ meetings: 2, winsA: 1, winsB: 1, draws: 0, doubleLosses: 0 });
    expect(distinct(selectsFor(db.from, 'matches'))).toEqual([SIDES, BOUTS]);
    expect(distinct(filtersFor(db.from, 'matches', 'eq'))).toEqual([
      ['id', 'now'],
      ['status', 'completed'],
    ]);
    expect(distinct(filtersFor(db.from, 'matches', 'or'))).toEqual([
      [`red_registration_id.in.(fal:${DUPONT}),blue_registration_id.in.(fal:${DUPONT})`],
    ]);
    expect(selectsFor(db.from, 'global_persons')[0]).toBe(PROFILES);
    expect(filtersFor(db.from, 'global_persons', 'in')[0]).toEqual(['id', [DUPONT, MARTIN]]);
    expect(distinct(selectsFor(db.from, 'registrations'))).toEqual([ENTRIES]);
    expect(distinct(filtersFor(db.from, 'registrations', 'in'))).toEqual([
      ['persons.global_person_id', [DUPONT, MARTIN]],
    ]);
  });

  it('puts no id of a profile or an entry on the wire', async () => {
    const said = JSON.stringify(await open().service.ofBout('met'));
    expect(said).toContain('Martin');
    expect(said).not.toContain('gp-');
    expect(said).not.toContain('fal:');
  });

  it('lists the bouts of the two only, over every public Event, and only the completed ones', async () => {
    const pair = (tournament: 'club' | 'draft-tournament' | 'draft-event' | 'test-event') => [
      entry(tournament, MARTIN),
      entry(tournament, DUPONT),
    ];
    const { service } = open({
      entries: [
        ...pair('club'),
        ...pair('draft-tournament'),
        ...pair('draft-event'),
        ...pair('test-event'),
      ],
      bouts: [
        bout('at the club', 'club', DUPONT, MARTIN),
        bout('in a draft Tournament', 'draft-tournament', MARTIN, DUPONT),
        bout('in a draft Event', 'draft-event', MARTIN, DUPONT),
        bout('in a test Event', 'test-event', MARTIN, DUPONT),
        bout('against a third', 'fal', MARTIN, THIRD),
        bout('a third against him', 'fal', THIRD, MARTIN),
        bout('a third against the other', 'fal', THIRD, DUPONT),
        bout('no opponent', 'fal', MARTIN, null),
        bout('voided', 'fal', MARTIN, DUPONT, { status: 'voided' }),
        bout('in play', 'fal', MARTIN, DUPONT, { status: 'running' }),
      ],
    });

    expect(ids(await service.ofBout('met'))).toEqual(['at the club', 'met']);
  });

  it('two who never met have a count of zero and no line', async () => {
    const { db, service } = open({
      entries: [entry('club', THIRD)],
      bouts: [bout('next', 'club', MARTIN, THIRD, { status: 'scheduled' })],
    });

    const answer = shown(await service.ofBout('next'));

    expect(answer.count.meetings).toBe(0);
    expect(answer.lines).toEqual([]);
    // They share FAL 2025, where they did not meet: its bouts are read, and none is theirs.
    expect(distinct(selectsFor(db.from, 'matches'))).toEqual([SIDES, BOUTS]);
  });

  const TODAY = { deleted_at: '2026-01-01T00:00:00Z' };
  const NOTHING: Array<[string, World, string]> = [
    ['a team side', { bouts: [bout('teams', 'fal', null, null)] }, 'teams'],
    ['an empty side', { bouts: [bout('waiting', 'fal', MARTIN, null)] }, 'waiting'],
    [
      'a Person with no profile',
      {
        bouts: [
          bout('guest', 'fal', MARTIN, DUPONT, { blue: { persons: { global_person_id: null } } }),
        ],
      },
      'guest',
    ],
    ['one profile on both sides', { bouts: [bout('self', 'fal', MARTIN, MARTIN)] }, 'self'],
    ['red hidden', { martin: HIDDEN }, 'met'],
    ['blue hidden', { dupont: HIDDEN }, 'met'],
    ['a deleted profile', { dupont: TODAY }, 'met'],
    ['a merged one', { dupont: { merged_into_id: THIRD } }, 'met'],
    ['an erased one', { martin: { account_deleted_at: '2026-01-01T00:00:00Z' } }, 'met'],
  ];
  it.each(NOTHING)('has nothing to show for %s', async (_case, world, asked) => {
    expect(await open(world).service.ofBout(asked)).toEqual({ shown: false });
  });

  it('pages that ask at once share one answer, and the next one is read again', async () => {
    const { db, service } = open();
    const reads = () => selectsFor(db.from, 'registrations').length;
    const alone = await service.ofBout('met').then(reads);

    const answers = await Promise.all([1, 2, 3].map(() => service.ofBout('met')));
    expect(answers.map(ids)).toEqual([['met'], ['met'], ['met']]);
    expect(reads()).toBe(2 * alone);

    await service.ofBout('met');
    expect(reads()).toBe(3 * alone);
  });

  it('a read begun before the bout changed does not answer a page that asks after', async () => {
    const now = bout('now', 'fal', MARTIN, DUPONT, { status: 'running' });
    const { db, service } = open({ bouts: [now] });
    const reads = () => selectsFor(db.from, 'registrations').length;
    const alone = await service.ofBout('now').then(reads);

    const before = service.ofBout('now');
    // Asked while the first is still reading: the bout ends in between.
    const after = Promise.resolve().then(() => {
      Object.assign(now, { status: 'completed', updated_at: '2025-03-14T09:09:00+00:00' });
      return service.ofBout('now');
    });
    await before;
    expect(ids(await after)).toContain('now');
    expect(reads()).toBe(3 * alone);
  });

  it('a failed read is not kept: the next page is answered', async () => {
    quietFailedCalls();
    const { db, service } = open();
    failCall(db.from, { table: 'registrations', verb: 'select', columns: ENTRIES });
    await expect(service.ofBout('met')).rejects.toBeInstanceOf(OwnWordsError);
    expect(ids(await service.ofBout('met'))).toEqual(['met']);
  });

  it('does not know an unknown bout', async () => {
    await expect(open().service.ofBout('unknown')).rejects.toEqual(
      new NotFoundException('Match not found'),
    );
  });

  it.each([
    ['matches', SIDES],
    ['global_persons', PROFILES],
    ['registrations', ENTRIES],
    ['matches', BOUTS],
  ])('a failed read of %s is a fault, never "no meeting"', async (table, columns) => {
    quietFailedCalls();
    const { db, service } = open();
    const ran = failCall(db.from, { table, verb: 'select', columns });

    await expect(service.ofBout('met')).rejects.toEqual(
      new OwnWordsError(lostOf(`the read of ${table}`)),
    );
    expect(ran()).toBe(true);
  });
});

describe('HeadToHeadService.ofFighters', () => {
  it('answers from the side of the first address', async () => {
    const { db, service } = open();
    const one = shown(await service.ofFighters('martin', 'dupont'));
    const other = shown(await service.ofFighters('dupont', 'martin'));

    const brief = ({ nameA, count, lines }: HeadToHeadShown) => [
      nameA,
      count.winsA,
      count.winsB,
      lines[0]?.scoreA,
      lines[0]?.scoreB,
    ];
    expect(brief(one)).toEqual(['Martin', 1, 0, 7, 5]);
    expect(brief(other)).toEqual(['Dupont', 0, 1, 5, 7]);
    expect(filtersFor(db.from, 'global_persons', 'eq').slice(0, 2)).toEqual([
      ['slug', 'martin'],
      ['slug', 'dupont'],
    ]);
  });

  it.each<[string, World, string, string]>([
    ['an unknown first address', {}, 'nobody', 'dupont'],
    ['an unknown second one', {}, 'martin', 'nobody'],
    ['a hidden profile, exactly as an unknown one', { dupont: HIDDEN }, 'martin', 'dupont'],
    ['the same address twice', {}, 'martin', 'martin'],
  ])('has nothing to show for %s', async (_case, world, a, b) => {
    expect(await open(world).service.ofFighters(a, b)).toEqual({ shown: false });
  });

  it('a failed read is a fault, never "nothing to show"', async () => {
    quietFailedCalls();
    const { db, service } = open();
    const ran = failCall(db.from, { table: 'global_persons', verb: 'select', columns: 'id' });
    await expect(service.ofFighters('martin', 'dupont')).rejects.toEqual(
      new OwnWordsError(lostOf('the read of global_persons')),
    );
    expect(ran()).toBe(true);
  });
});
