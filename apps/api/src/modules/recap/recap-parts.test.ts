/**
 * What Léa Fontaine did at the "Open des Deux Rives", and whether it is over (rulings 1911, 1912, 1929): the
 * rules, over rows already read. The Event runs on 26 and 27 December 2026, on the clock of Paris.
 */
import { describe, expect, it } from 'vitest';
import { isReady, partOf, type PersonRows, type RecapPart } from './recap-parts';
import {
  crewBout,
  did,
  entry,
  eventRow,
  fight,
  gaveUp,
  inTeam,
  seat,
  session,
  teaches,
  tournament,
  workshop,
} from './recap.fixtures';

const DONE = tournament('t-longsword', 'completed');
const GOING = tournament('t-sabre', 'running');
const at = (time: string, day = '2026-12-26') => new Date(`${day}T${time}:00Z`);
const part = (over: Partial<PersonRows>, now = at('19:00')): RecapPart => partOf(did(over), now);
const NOTHING = { fought: false, refereed: false, followed: false, taught: false };

describe('a Fighter', () => {
  it('waits for the last of the Tournaments of an entry', () => {
    const longsword = entry('checked_in', DONE, [fight('m1')]);
    const both = [longsword, entry('registered', GOING, [fight('m2')])];
    expect(part({ entries: both })).toMatchObject({ did: { fought: true }, over: false });
    const ended = tournament('t-sabre', 'completed');
    const over = part({ entries: [longsword, entry('registered', ended, [fight('m2')])] });
    expect(over).toEqual({ did: { ...NOTHING, fought: true }, over: true, disqualified: false });
    expect(isReady(over)).toBe(true);
  });

  it('waits for a Tournament not fought in yet', () => {
    const entries = [entry('checked_in', DONE, [fight('m1')]), entry('registered', GOING)];
    expect(part({ entries }).over).toBe(false);
  });

  it('is not held back by a place on a waiting list', () => {
    const entries = [entry('checked_in', DONE, [fight('m1')]), entry('waitlist', GOING)];
    expect(part({ entries }).over).toBe(true);
  });

  it('who withdrew after five bouts fought, and is not disqualified', () => {
    const five = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => fight(id));
    expect(part({ entries: [entry('withdrawn', DONE, five)] })).toEqual({
      did: { ...NOTHING, fought: true },
      over: true,
      disqualified: false,
    });
  });

  it('who withdrew after a bout waits for the Tournament; one who fought none does not', () => {
    expect(part({ entries: [entry('withdrawn', GOING, [fight('m1')])] }).over).toBe(false);
    expect(part({ entries: [entry('withdrawn', GOING, [gaveUp('m1')])] }).over).toBe(true);
  });

  it('is disqualified by one entry', () => {
    const entries = [
      entry('checked_in', DONE, [fight('m1')]),
      entry('disqualified', tournament('t-rapier', 'completed'), [fight('m2')]),
    ];
    expect(part({ entries })).toMatchObject({ did: { fought: true }, disqualified: true });
  });

  it('did not fight a bout given up before its Start, and did fight one given up after', () => {
    expect(part({ entries: [entry('registered', DONE, [gaveUp('m1')])] }).did.fought).toBe(false);
    const started = fight('m1', { end_reason: 'black_card' });
    expect(part({ entries: [entry('registered', DONE, [started])] }).did.fought).toBe(true);
    // A paper result has no Start, and was fought.
    const onPaper = fight('m1', { started_at: null });
    expect(part({ entries: [entry('registered', DONE, [onPaper])] }).did.fought).toBe(true);
  });

  it('who registered and fought nothing did nothing: no recap (ruling 1910)', () => {
    const nothing = part({
      event: eventRow({ status: 'completed' }),
      entries: [entry('registered', DONE)],
    });
    expect(nothing).toEqual({ did: NOTHING, over: true, disqualified: false });
    expect(isReady(nothing)).toBe(false);
  });
});

describe('a member of a team', () => {
  it('fought the bouts that were fought, not one given up before its Start', () => {
    expect(part({ teams: [inTeam(DONE, [fight('m1')])] }).did.fought).toBe(true);
    expect(part({ teams: [inTeam(DONE, [gaveUp('m1')])] }).did.fought).toBe(false);
  });

  it('waits for the Tournament of a live seat, and of a team left after a bout', () => {
    expect(part({ teams: [inTeam(GOING)] }).over).toBe(false);
    expect(part({ teams: [inTeam(GOING, [fight('m1')], { seated: false })] }).over).toBe(false);
    expect(part({ teams: [inTeam(GOING, [gaveUp('m1')], { seated: false })] }).over).toBe(true);
  });

  it.each(['withdrawn', 'disqualified'])(
    'of a team that is %s waits for the Tournament only after a bout fought for it',
    (outStatus) => {
      expect(part({ teams: [inTeam(GOING, [], { outStatus })] }).over).toBe(true);
      expect(part({ teams: [inTeam(GOING, [gaveUp('m1')], { outStatus })] }).over).toBe(true);
      expect(part({ teams: [inTeam(GOING, [fight('m1')], { outStatus })] }).over).toBe(false);
    },
  );

  it('is disqualified with the team (ruling 1929), not withdrawn with it', () => {
    const of = (outStatus: string) => part({ teams: [inTeam(DONE, [fight('m1')], { outStatus })] });
    expect(of('disqualified').disqualified).toBe(true);
    expect(of('withdrawn').disqualified).toBe(false);
  });

  it('who left the team before it was disqualified is not', () => {
    const left = inTeam(DONE, [fight('m1')], { outStatus: 'disqualified', seated: false });
    expect(part({ teams: [left] }).disqualified).toBe(false);
  });
});

describe('the crew', () => {
  const refereed = crewBout('m1', DONE);

  it('waits for a bout still to come', () => {
    const planned = crewBout('m2', GOING, { status: 'scheduled', started_at: null });
    const crewed = part({ crewBouts: [refereed, planned] });
    expect(crewed).toMatchObject({ did: { refereed: true }, over: false });
  });

  it('does not wait for a bout nobody fights: its Tournament is completed, or it is voided', () => {
    const never = crewBout('m2', DONE, { status: 'scheduled', started_at: null });
    expect(part({ crewBouts: [refereed, never] }).over).toBe(true);
    const voided = crewBout('m2', GOING, { status: 'voided' });
    expect(part({ crewBouts: [refereed, voided] }).over).toBe(true);
  });

  it('refereed nothing when every bout was voided, given up before its Start or never fought', () => {
    const crewBouts = [
      crewBout('m1', DONE, { status: 'voided' }),
      crewBout('m2', DONE, { started_at: null, end_reason: 'forfeit' }),
      crewBout('m3', DONE, { status: 'scheduled', started_at: null }),
    ];
    expect(part({ crewBouts })).toMatchObject({ did: NOTHING, over: true });
  });
});

describe('a Workshop', () => {
  it('is over when its session ends', () => {
    const seats = [seat(session('s1'))];
    expect(part({ seats }, at('15:59'))).toMatchObject({ did: { followed: true }, over: false });
    expect(part({ seats }, at('16:00')).over).toBe(true);
    const taught = [teaches([session('s1')])];
    expect(part({ taught }, at('15:59'))).toMatchObject({ did: { taught: true }, over: false });
    expect(part({ taught }, at('16:00')).over).toBe(true);
  });

  it('with no end time ends after the length of the Workshop', () => {
    const open = session('s1', { ends_at: null });
    const seats = [seat(open, { by: workshop('w-1', { duration_minutes: 90 }) })];
    expect(part({ seats }, at('15:29')).over).toBe(false);
    expect(part({ seats }, at('15:30')).over).toBe(true);
  });

  it('with no end time and no length ends with the Event, at 06:00 after its last day', () => {
    const seats = [seat(session('s1', { ends_at: null }))];
    expect(part({ seats }, at('04:59', '2026-12-28')).over).toBe(false);
    expect(part({ seats }, at('05:00', '2026-12-28')).over).toBe(true);
  });

  it('was followed by those ticked, once somebody was ticked by hand in the session', () => {
    const tickedByHand = new Set(['s1']);
    const absent = part({ seats: [seat(session('s1'))], tickedByHand });
    expect(absent).toMatchObject({ did: { followed: false }, over: true });
    const present = part({ seats: [seat(session('s1'), { ticked: true })], tickedByHand });
    expect(present.did.followed).toBe(true);
    // The other session, where nobody was ticked by hand, needs no tick.
    const other = part({ seats: [seat(session('s2'))], tickedByHand });
    expect(other.did.followed).toBe(true);
  });

  it('was not followed by one who was unticked by hand, after the arrival desk had ticked her', () => {
    const unticked = { ...seat(session('s1')), check_in_source: 'hand' };
    // Nobody else was ticked by hand in the session.
    expect(part({ seats: [unticked] })).toMatchObject({ did: { followed: false }, over: true });
  });

  it('cancelled holds nothing back, and nobody followed or taught it', () => {
    const cancelled = session('s1', { status: 'cancelled' });
    const none = part({ seats: [seat(cancelled)], taught: [teaches([cancelled])] }, at('09:00'));
    expect(none).toMatchObject({ did: NOTHING, over: true });
  });

  it('taught with no session yet is not taught', () => {
    expect(part({ taught: [teaches([])] })).toMatchObject({ did: NOTHING, over: true });
  });
});

describe('the Event', () => {
  it.each(['completed', 'archived'])('%s is over for everybody', (status) => {
    const rows = {
      entries: [entry('checked_in', GOING, [fight('m1')])],
      crewBouts: [crewBout('m2', GOING, { status: 'scheduled' })],
      seats: [seat(session('s1', { ends_at: '2026-12-29T10:00:00Z' }))],
    };
    expect(part(rows).over).toBe(false);
    expect(part({ ...rows, event: eventRow({ status }) }).over).toBe(true);
  });
});

// The Event completes by itself two mornings after its last day, and the message goes the morning after it: a bout
// that nobody fought must not take the message from the whole Tournament (ruling 1986).
describe('the last day is over, and nobody completed the Event yet', () => {
  const rows = {
    event: eventRow({ status: 'running', end_date: '2026-12-27' }),
    entries: [entry('checked_in', GOING, [fight('m1')])],
    crewBouts: [crewBout('m2', GOING, { status: 'scheduled' })],
  };
  it.each([
    ['before the Event closes', '2026-12-28T04:59:00Z', false],
    ['once it has closed, at 06:00 on its own clock', '2026-12-28T05:00:00Z', true],
  ])('%s', (_, now, over) => {
    expect(part(rows, new Date(now)).over).toBe(over);
  });
});

describe('what the public cannot see is as if it did not exist', () => {
  /** Something of each kind, still going on, so that a row that counts also holds back. */
  const everything = (tournamentStatus: string, workshopStatus: string, event = eventRow()) => {
    const of = tournament('t-hidden', tournamentStatus, event);
    const by = workshop('w-hidden', { status: workshopStatus }, event);
    return part(
      {
        event,
        entries: [entry('disqualified', of, [fight('m1')])],
        teams: [inTeam(of, [fight('m2')], { outStatus: 'disqualified' })],
        crewBouts: [crewBout('m3', of), crewBout('m4', of, { status: 'scheduled' })],
        seats: [seat(session('s1'), { by })],
        taught: [teaches([session('s2')], by)],
      },
      at('15:00'),
    );
  };
  const all = { fought: true, refereed: true, followed: true, taught: true };

  it('a published one counts', () => {
    expect(everything('running', 'published')).toEqual({
      did: all,
      over: false,
      disqualified: true,
    });
  });

  it.each([
    ['a draft Tournament and a draft Workshop', () => everything('draft', 'draft')],
    [
      'a test Event',
      () => everything('running', 'published', eventRow({ event_kind: 'test', status: 'running' })),
    ],
    ['a draft Event', () => everything('running', 'published', eventRow({ status: 'draft' }))],
  ])('%s', (_, hidden) => {
    expect(hidden()).toEqual({ did: NOTHING, over: true, disqualified: false });
  });
});

describe('ready', () => {
  it('needs something done, and that it is over', () => {
    const ready = (over: boolean, something: boolean) =>
      isReady({ over, did: { ...NOTHING, taught: something }, disqualified: false });
    expect([ready(true, true), ready(false, true), ready(true, false)]).toEqual([
      true,
      false,
      false,
    ]);
    expect(isReady(undefined)).toBe(false);
  });
});
