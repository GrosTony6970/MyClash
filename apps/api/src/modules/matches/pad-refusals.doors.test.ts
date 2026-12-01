import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { problemOf } from '../../common/api-exception.filter';
import { mockSupabase, type TableSeed } from '../../common/testing/supabase-chain';
import { boutGearSides } from '../checkin/match-gear-read';
import { fighterStatusDouble, forfeitsOver } from './fighter-status.fixtures';
import { ClockService } from './clock.service';
import { MatchesService } from './matches.service';
import { ScoringService } from './scoring.service';
import { PenaltiesService } from '../penalties/penalties.service';
import { ProtestsService } from '../protests/protests.service';
import {
  alreadyVoided,
  entryIdTaken,
  entryNotFound,
  lineupNotASide,
  matchGone,
  matchNotFound,
  notASide,
} from './pad-refusals';

/**
 * Refusals a scoring pad can meet, each with the code it says in the referee's language, and the
 * sentence every other screen reads. No sentence shows an id, and no line of the log is written:
 * anybody can ask a public read for a bout that is not there.
 *
 * The doors that need more of a bout to be reached have their code in their own tests: the rounds
 * (`round-end-late.new.test.ts`, `scoring.service.test.ts`), the level step, the forfeit
 * (`match-forfeits.second-press.test.ts`), the swap, the cards and the protests.
 */

const GONE = 'b0000000-0000-4000-8000-00000000000f';

let logged: unknown[];
beforeEach(() => {
  logged = [];
  for (const level of ['log', 'debug', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((line: unknown) => {
      logged.push(line);
    });
  }
});

const answered = (statusCode: number, code: string, message: string) => ({
  statusCode,
  code,
  message,
});

describe('each refusal, as the pad receives it', () => {
  it.each([
    ['a Match', () => matchNotFound(), answered(404, 'match_not_found', 'Match not found')],
    [
      'a Match of a queued entry',
      () => matchGone(),
      answered(400, 'match_not_found', 'Match not found'),
    ],
    [
      'Exchange',
      () => entryNotFound('Exchange'),
      answered(404, 'exchange_not_found', 'Exchange not found'),
    ],
    [
      'Penalty',
      () => entryNotFound('Penalty'),
      answered(404, 'penalty_not_found', 'Penalty not found'),
    ],
    [
      'Protest',
      () => entryNotFound('Protest'),
      answered(404, 'protest_not_found', 'Protest not found'),
    ],
  ])('%s: its id is in no answer', (_, refusal, answer) => {
    expect(problemOf(refusal())).toEqual(answer);
  });

  it('none writes a line of the log: the request line has the path', () => {
    matchNotFound();
    matchGone();
    entryNotFound('Penalty');

    expect(logged).toEqual([]);
  });

  it.each([
    [alreadyVoided('Exchange'), 'already_voided', 'Exchange is already voided'],
    [alreadyVoided('Penalty'), 'already_voided', 'Penalty is already voided'],
    [alreadyVoided('Protest'), 'already_voided', 'Protest is already voided'],
    [entryIdTaken('hit'), 'entry_id_taken', 'This id is the id of another hit'],
    [entryIdTaken('press'), 'entry_id_taken', 'This id is the id of another press'],
    [entryIdTaken('line-up'), 'entry_id_taken', 'This id is the id of another line-up'],
    [notASide('Its own words'), 'not_a_side', 'Its own words'],
    [lineupNotASide(), 'lineup_not_a_side', 'This team is not a side of the Match'],
  ])('%s', (refusal, code, message) => {
    expect(problemOf(refusal)).toEqual(answered(400, code, message));
  });
});

const BOUT = {
  id: 'm1',
  status: 'scheduled',
  locked_at: null,
  red_registration_id: 'reg-red',
  blue_registration_id: 'reg-blue',
};
const VOIDED_HIT = { id: 'x-voided', match_id: 'm1', voided: true, sequence: 1 };

/** The services of the doors below, over one seeded bout. */
function doors(over: Record<string, TableSeed> = {}) {
  const db = mockSupabase({
    matches: { rows: [BOUT] },
    exchanges: { rows: [VOIDED_HIT] },
    match_events: { rows: [] },
    match_penalties: { rows: [] },
    match_protests: { rows: [] },
    vw_tournament_query_matches: { rows: [] },
    ...over,
  });
  const none = undefined as never;
  return {
    db,
    matches: new MatchesService(db as never, {} as never, none, none, none),
    clock: new ClockService(db as never),
    forfeits: forfeitsOver(db, fighterStatusDouble()),
    scoring: new ScoringService(db as never, {} as never, new ClockService(db as never)),
    cards: new PenaltiesService(db as never, none, none, none, none, none, fighterStatusDouble()),
    protests: new ProtestsService(db as never, {} as never, {} as never),
    gear: (id: string) => boutGearSides(db as never, 'event-1', id, new Logger('gear')),
  };
}
type Doors = ReturnType<typeof doors>;

const CARD = { clientUuid: 'c-1', registrationId: 'reg-red', directCard: 'yellow' };
const PAD = { staffAccountId: 'staff-1' };
const MATCH_GONE = answered(404, 'match_not_found', 'Match not found');
const HIT_GONE = answered(404, 'exchange_not_found', 'Exchange not found');
const HIT_VOIDED = answered(400, 'already_voided', 'Exchange is already voided');

describe('the doors', () => {
  it.each<[string, (d: Doors) => Promise<unknown>, object]>([
    ['the read of a bout', (d) => d.matches.getMatch(GONE), MATCH_GONE],
    ['the read of its summary', (d) => d.matches.getMatchSummary(GONE), MATCH_GONE],
    ['a colour swap', (d) => d.matches.swapFighterColor(GONE), MATCH_GONE],
    ['a clock action', (d) => d.clock.clockAction(GONE, 'start'), MATCH_GONE],
    ['a clock adjustment', (d) => d.clock.adjustTime(GONE, 1000), MATCH_GONE],
    [
      'a forfeit',
      (d) =>
        d.forfeits.createForfeit(GONE, {
          forfeitingRegistrationId: 'reg-red',
          reason: 'voluntary',
        } as never),
      MATCH_GONE,
    ],
    ['an End round', (d) => d.scoring.endRoundOnTime(GONE), MATCH_GONE],
    ['a round advance', (d) => d.scoring.advanceRound(GONE), MATCH_GONE],
    ['a level step', (d) => d.clock.advanceLevelResolution(GONE), MATCH_GONE],
    ['a card', (d) => d.cards.createPenalty(GONE, CARD as never, PAD), MATCH_GONE],
    ['a protest', (d) => d.protests.createProtest(GONE, CARD as never, PAD), MATCH_GONE],
    ['the pad’s gear panel', (d) => d.gear(GONE), MATCH_GONE],
    ['the gear panel of another Event’s bout', (d) => d.gear('m1'), MATCH_GONE],
    ['the undo of a hit', (d) => d.matches.voidExchange(GONE, {}), HIT_GONE],
    ['the edit of a hit', (d) => d.matches.editExchange(GONE, {} as never), HIT_GONE],
    ['the undo of a hit voided', (d) => d.matches.voidExchange('x-voided', {}), HIT_VOIDED],
    [
      'the edit of a hit voided',
      (d) => d.matches.editExchange('x-voided', {} as never),
      HIT_VOIDED,
    ],
    [
      'a clock action the clock cannot do',
      (d) => d.clock.clockAction('m1', 'halt'),
      answered(
        400,
        'clock_status_refused',
        "Cannot halt clock when status is 'idle'. Allowed: start",
      ),
    ],
    [
      'an Unlock by a scorekeeper',
      (d) => d.matches.unlockMatch('m1', { userId: 'u-1' }),
      answered(400, 'organiser_only', 'Organizer permission required'),
    ],
  ])('%s', async (_, ask, answer) => {
    const opened = doors();

    const refusal = await ask(opened).catch((error: unknown) => error);

    expect(problemOf(refusal)).toEqual(answer);
    expect(opened.db.writes).toEqual([]);
  });
});
