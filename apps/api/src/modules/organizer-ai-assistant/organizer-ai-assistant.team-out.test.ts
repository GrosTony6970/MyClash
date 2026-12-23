/**
 * `set_team_out` in the draft engine (slice S9, ruling 1080): what the yes presses, which count that moved
 * refuses it, and what a press cut short says. The checks are the real owner's; what a press does to the
 * Matches is `team-status.*.test.ts`'s, so `setOut` is a double here.
 */
import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { databaseFailed } from '../../common/database-failed';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { writesTo } from '../../common/testing/supabase-chain';
import { EVENT_CHANGED } from './event-actions';
import { resetHarness, TOURNAMENT_1 } from './organizer-ai-assistant.harness';
import { DRAFTS } from './organizer-ai-assistant.row-drafts.fixtures';
import { boutOf, forfeitOf, LYON_A, NICE, PARIS_B, teamOf } from './team-drafts.fixtures';
import { TEAMS_CHANGED_MEANWHILE, TEAMS_OVER } from './team-kinds';
import { SET_TEAM_OUT, setTeamOutAction, STOPPED } from './team-out-action';
import { applying, teamGround, type World } from './teams-save.fixtures';

beforeEach(resetHarness);

const WITHDRAWN = { out_status: 'withdrawn', out_since: '2026-12-10T09:45:00.000Z' };
const MATCHES = [boutOf('m-1', LYON_A, PARIS_B), boutOf('m-2', LYON_A, NICE)];
const IN: World = { matches: MATCHES, teams: [teamOf(NICE, 'Nice')] };
const OUT: World = {
  ...IN,
  lyon: { seats: ['marc'], over: WITHDRAWN },
  matches: [boutOf('m-1', LYON_A, PARIS_B, { status: 'completed', winner_team_id: PARIS_B })],
  forfeits: [forfeitOf('m-1', LYON_A, PARIS_B)],
};

async function draftIn(world: World, to: 'withdrawn' | null) {
  const { owners, ground } = await teamGround(world);
  const built = await setTeamOutAction({ owners, actorUserId: 'user-1' }, ground, LYON_A, to);
  if (!('action' in built)) throw new Error(built.refusal);
  return JSON.parse(JSON.stringify(built.action)) as Record<string, unknown>;
}
/** The draft made in `before`, applied in `now`; `press`: what the owner's press does. */
async function applied(
  before: World,
  to: 'withdrawn' | null,
  now: World = before,
  press: () => Promise<unknown> = () => Promise.resolve({}),
) {
  const world = applying(await draftIn(before, to), now, 'team_out');
  const setOut = vi.spyOn(world.owners.teamStatus, 'setOut').mockImplementation(press as never);
  return { ...world, setOut };
}

describe('the Apply of a team taken out or brought back', () => {
  it.each<[string, World, 'withdrawn' | null, object]>([
    ['out', IN, 'withdrawn', { outStatus: 'withdrawn', expected: null }],
    ['back', OUT, null, { outStatus: null, expected: 'withdrawn' }],
  ])('presses once, with the status the words were made from: %s', async (_, before, to, dto) => {
    const { apply, setOut } = await applied(before, to);
    await expect(apply()).resolves.toMatchObject({ status: 'applied' });
    expect(setOut.mock.calls).toEqual([[TOURNAMENT_1, LYON_A, dto, 'user-1']]);
  });

  const paris = { seats: ['lea' as const, 'tom' as const] };
  it.each<[string, World, 'withdrawn' | null, World]>([
    [
      'one more Match to forfeit',
      IN,
      'withdrawn',
      { ...IN, matches: [...MATCHES, boutOf('m-3', PARIS_B, LYON_A)] },
    ],
    [
      'a Match of it fought since',
      IN,
      'withdrawn',
      { ...IN, matches: [MATCHES[0]!, boutOf('m-2', LYON_A, NICE, { status: 'completed' })] },
    ],
    ['taken out by hand', IN, 'withdrawn', { ...IN, lyon: { seats: ['marc'], over: WITHDRAWN } }],
    [
      'a Match of it running',
      IN,
      'withdrawn',
      { ...IN, matches: [boutOf('m', LYON_A, NICE, { status: 'running' })] },
    ],
    ['the bracket was filled since', IN, 'withdrawn', { ...IN, bracketFilled: true }],
    ['brought back by hand', OUT, null, IN],
    ['the other team went out since', OUT, null, { ...OUT, paris: { ...paris, over: WITHDRAWN } }],
    [
      'a reserve took its place',
      OUT,
      null,
      { ...OUT, forfeits: [{ ...forfeitOf('m-1', LYON_A, PARIS_B), replaced_at: 'x' }] },
    ],
    ['the bracket was filled', OUT, null, { ...OUT, bracketFilled: true }],
    [
      'its seat in the bracket was given away',
      { ...OUT, bracketFilled: LYON_A },
      null,
      { ...OUT, bracketFilled: true },
    ],
    ['the Tournament is full', OUT, null, { ...OUT, tournament: { max_participants: 2 } }],
  ])('%s: "ask again", and nothing is pressed', async (_, before, to, now) => {
    const { apply, setOut, db } = await applied(before, to, now);
    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(setOut).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it('the Tournament is over: it says so', async () => {
    const { apply } = await applied(IN, 'withdrawn', {
      ...IN,
      tournament: { status: 'completed' },
    });
    await expect(apply()).rejects.toMatchObject({ response: TEAMS_OVER });
  });
});

describe('a press that fails after the yes', () => {
  /** The press writes the status of Lyon A, or not, then fails. */
  const failing = async (
    before: World,
    to: 'withdrawn' | null,
    { written, error }: { written: boolean; error: Error },
  ) => {
    const world = await applied(before, to, before, () => {
      const row = world.rows.teams.find((team) => team['id'] === LYON_A)!;
      if (written) row['out_status'] = to;
      return Promise.reject(error);
    });
    return world;
  };
  const broken = () => new Error('Bout m-1 was not forfeited: Marc Duval');

  it.each<['out' | 'back', World, 'withdrawn' | null]>([
    ['out', IN, 'withdrawn'],
    ['back', OUT, null],
  ])('once the status is written: the repair (%s), and no name kept', async (which, before, to) => {
    const world = await failing(before, to, { written: true, error: broken() });
    await expect(world.apply()).rejects.toMatchObject({ response: STOPPED[which] });
    const kept = JSON.stringify([
      writesTo(world.db, DRAFTS).at(-1)!.row,
      ...writesTo(world.db, 'audit_log').map(({ row }) => row),
    ]);
    expect(kept).toContain(STOPPED[which].message);
    expect(kept).not.toMatch(/Marc|Duval|Lyon/);
  });

  it('before the status is written: a failure, never the repair of a press', async () => {
    quietFailedCalls();
    const error = databaseFailed('the write of teams', { code: '57014' });
    const world = await failing(IN, 'withdrawn', { written: false, error });
    await expect(world.apply()).rejects.toBe(error);
  });

  // Another organiser takes the team out with the same word at the same time: the status is as asked, and
  // this press wrote nothing.
  it('refused by the owner before its write: nothing was saved, whatever the status is', async () => {
    const error = new ConflictException({ reason: 'team_status_changed', message: 'x' });
    const world = await failing(IN, 'withdrawn', { written: true, error });
    await expect(world.apply()).rejects.toMatchObject({ response: TEAMS_CHANGED_MEANWHILE });
  });
});

it('a draft that is both a way out and a way back is refused', async () => {
  const [out, back] = [await draftIn(IN, 'withdrawn'), await draftIn(OUT, null)];
  const words = ['A team is taken out, or brought back, and never both'];
  expect(SET_TEAM_OUT.faults({ ...out, back: back['back'] })).toEqual(words);
  expect(SET_TEAM_OUT.faults({ ...back, to: 'disqualified' })).toEqual(words);
  expect(SET_TEAM_OUT.faults(out)).toEqual([]);
  expect(SET_TEAM_OUT.faults(back)).toEqual([]);
});
