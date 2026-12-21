import { beforeEach, describe, expect, it } from 'vitest';
import { queriedTables, type SupabaseRow } from '../../../common/testing/supabase-chain';
import {
  ANNA,
  dutiesOutsideDays,
  JEAN,
  LEO,
  MARC,
  OTHER_JEAN,
  PAUL,
  qualifications,
  refereeTables,
} from '../../organizer-ai-assistant/referee-drafts.fixtures';
import { refereeHasRefereed } from '../../referees/off-the-list';
import { refereeBoardLocked } from '../../referees/referee-lock';
import {
  assertOrgRole,
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  resetWorld,
  savedDraft,
  sealedIn,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftRefereeRoster, type AskedReferee } from './referee-roster-draft';

/**
 * `draft_referee_roster` (slice S8; rulings 1049, 1050, 1063). Marie tells Claude who referees at FAL
 * 2026, in which role and on which day. The tool saves ONE draft and answers it in words; nobody is put
 * on the list before her "yes", and the owners are only asked their checks.
 */
function run(people: AskedReferee[], over: object = {}) {
  const h = harness();
  return { h, result: draftRefereeRoster({ event: 'fal-2026', people, ...over }, caller, h.deps) };
}

/** The tool's refusal, checked to hold neither an id nor an address, with nothing saved. */
async function refused(people: AskedReferee[], over: object = {}) {
  const { h, result } = run(people, over);
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}

/** The action one call saved. */
async function saved(people: AskedReferee[]) {
  await run(people).result;
  expect(createDraftFromAction).toHaveBeenCalledTimes(1);
  const [, , actions] = createDraftFromAction.mock.calls[0]!;
  expect(actions).toHaveLength(1);
  return (actions as Record<string, unknown>[])[0]!;
}
const change = (personId: string, name: string, over: object = {}) => ({
  personId,
  name,
  added: false,
  rolesHeld: [],
  roles: [],
  days: null,
  ...over,
});
const ASSESSOR = { id: 'assessor', name: 'Assesseur' };
const DIRECTOR = { id: 'director', name: 'Déclarant' };

beforeEach(() => {
  resetWorld();
  world.tables = refereeTables(EVENT);
});

describe('draft_referee_roster saves one draft', () => {
  it('of who comes, the roles, the days before and after, and who leaves with how many assignments', async () => {
    dutiesOutsideDays.mockResolvedValue(new Map([[PAUL, 2]]));
    const readable = [{ kind: 'update_referees' }];
    createDraftFromAction.mockResolvedValue(savedDraft({ draftType: 'referee_roster', readable }));
    const { result } = run([
      { name: 'costa anna', roles: ['assesseur'] },
      { name: 'Paul Petit', days: [{ date: '2026-03-14' }, { date: '2026-03-15', to: '16:00' }] },
      { name: 'Marc Roux', takeOff: true },
      { name: 'Jean Martin', club: 'Lyon AMHE', roles: ['Table'] },
    ]);
    const answer = await result;

    const after = [
      { date: '2026-03-14', fromMinute: null, toMinute: null },
      { date: '2026-03-15', fromMinute: 0, toMinute: 960 },
    ];
    expect(createDraftFromAction).toHaveBeenCalledExactlyOnceWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'update_referees',
          changes: [
            change(ANNA, 'Anna Costa', { added: true, rolesHeld: ['Table'], roles: [ASSESSOR] }),
            change(PAUL, 'Paul Petit', {
              days: {
                ask: [{ date: '2026-03-14' }, { date: '2026-03-15', fromMinute: 0, toMinute: 960 }],
                before: [{ date: '2026-03-14', fromMinute: 540, toMinute: 720 }],
                after,
                dutiesOutside: 2,
              },
            }),
          ],
          off: [{ personId: MARC, name: 'Marc Roux', duties: 2 }],
          unchanged: [
            {
              personId: JEAN,
              name: 'Jean Martin',
              club: 'Lyon AMHE',
              roles: ['table'],
              days: null,
            },
          ],
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: readable, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ eventId: EVENT });
    expect(dutiesOutsideDays).toHaveBeenCalledExactlyOnceWith(EVENT, new Map([[PAUL, after]]));
    // The owner's checks, as Marie, and never its writes.
    expect(qualifications.checkRemoveReferee.mock.calls).toEqual([[EVENT, MARC, caller.userId]]);
    for (const write of [
      'ensureEventReferee',
      'removeEventReferee',
      'upsert',
      'updateAvailability',
    ] as const) {
      expect(qualifications[write]).not.toHaveBeenCalled();
    }
  });

  it('a name alone puts somebody on the list, and every day is no restriction', async () => {
    const action = await saved([{ name: 'Léo Blanc' }, { name: 'Paul Petit', days: [] }]);
    expect(action['changes']).toEqual([
      change(LEO, 'Léo Blanc', { added: true }),
      change(PAUL, 'Paul Petit', {
        days: {
          ask: [],
          before: [{ date: '2026-03-14', fromMinute: 540, toMinute: 720 }],
          after: [],
          dutiesOutside: 0,
        },
      }),
    ]);
    expect(dutiesOutsideDays).not.toHaveBeenCalled();
  });
});

describe('who a name means', () => {
  it('with days in any order: by date in the words, and no change when they are the ones they have', async () => {
    const both = [{ date: '2026-03-15', to: '16:00' }, { date: '2026-03-14' }];
    const action = await saved([{ name: 'Léo Blanc', days: both }]);
    expect(action).toMatchObject({
      changes: [
        {
          days: {
            after: [
              { date: '2026-03-14', fromMinute: null, toMinute: null },
              { date: '2026-03-15', fromMinute: 0, toMinute: 960 },
            ],
          },
        },
      ],
    });
    const row = { event_id: EVENT, person_id: PAUL };
    world.tables['event_referee_days'] = {
      rows: [
        { ...row, day: '2026-03-14', from_minute: null, to_minute: null },
        { ...row, day: '2026-03-15', from_minute: 0, to_minute: 960 },
      ],
    };
    createDraftFromAction.mockClear();
    expect(await refused([{ name: 'Paul Petit', days: both }])).toContain('Nothing to change');
  });

  it('for roles, days or a take-off: the one on the list, with their club', async () => {
    const jean = { personId: JEAN, name: 'Jean Martin', club: 'Lyon AMHE' };
    expect(await saved([{ name: 'Jean Martin', takeOff: true }])).toMatchObject({
      off: [{ ...jean, duties: 1 }],
    });
  });

  it('with the club of the other one: the other one, who comes onto the list', async () => {
    const asked = { name: 'Jean Martin', club: 'salle test', roles: ['Déclarant'] };
    expect(await saved([asked])).toMatchObject({
      changes: [
        change(OTHER_JEAN, 'Martin Jean', { club: 'Salle Test', added: true, roles: [DIRECTOR] }),
      ],
    });
  });

  it('for a name alone that fits two people: asked, never guessed', async () => {
    const words = await refused([{ name: 'Jean Martin' }]);
    expect(words).toBe(
      'Several people of one name on FAL 2026: Jean Martin (Lyon AMHE or Salle Test). Say which one with `club`.',
    );
  });
});

describe('draft_referee_roster refuses, and saves nothing', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run([{ name: 'Paul Petit' }]);
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
  });

  it('a caller who is no admin, and an Event that is over', async () => {
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await refused([{ name: 'Léo Blanc' }])).toBe(
      "Only the organisation's admins can make drafts at FAL 2026.",
    );
    world.eventStatus = 'completed';
    expect(await refused([{ name: 'Léo Blanc' }])).toBe(
      'FAL 2026 is over: nothing there can change now.',
    );
  });

  it('every problem of the list in one answer', async () => {
    qualifications.checkRemoveReferee.mockRejectedValue(refereeHasRefereed());
    const words = await refused([
      { name: 'Paul Petit', roles: ['Arbitre'] },
      { name: 'Zoé Faure' },
      { name: 'Anna Costa', takeOff: true },
      { name: 'Nina Vidal' },
      { name: 'Léo Blanc', days: [{ date: '2026-03-20' }] },
      { name: 'Jean Martin', club: 'Lyon AMHE', roles: ['Assesseur'] },
      { name: 'Marc Roux', takeOff: true },
      { name: 'lea@example.com' },
    ]);
    for (const said of [
      'Not on the referee list of FAL 2026: Anna Costa. event_referees gives the names of the list.',
      'Not on FAL 2026: Zoé Faure, person 8 of the list. Add them to the Event first with draft_people, or correct the name.',
      'No such role: Arbitre. The Event has: Déclarant, Assesseur, Table.',
      'MyClash has no profile for Nina Vidal.',
      "2026-03-20 is outside the Event's dates (2026-03-14 to 2026-03-15).",
      // The hidden role counts: the owner counts it.
      'Jean Martin (Lyon AMHE) has 3 roles already (Déclarant, Table, Caméra), and one person has at most 3 at an Event.',
      'They have refereed a bout that has started, so they stay on the referee list: Marc Roux.',
    ]) {
      expect(words).toContain(said);
    }
  });

  it.each<[string, AskedReferee[], string]>([
    ['a hidden role', [{ name: 'Paul Petit', roles: ['Caméra'] }], 'No such role: Caméra.'],
    [
      'one person twice',
      [{ name: 'Léo Blanc' }, { name: 'Blanc Leo', roles: ['Table'] }],
      'Given twice in this list: Léo Blanc. Give each person once.',
    ],
    [
      'a take-off with days',
      [{ name: 'Paul Petit', takeOff: true, days: [] }],
      'Taken off, and given roles or days: Paul Petit. Ask one or the other.',
    ],
    [
      'an end before its start',
      [{ name: 'Paul Petit', days: [{ date: '2026-03-14', from: '16:00', to: '09:00' }] }],
      'The days of Paul Petit are not clear: give each date once, and `from` before `to`.',
    ],
    [
      'a date twice',
      [{ name: 'Paul Petit', days: [{ date: '2026-03-14' }, { date: '2026-03-14' }] }],
      'The days of Paul Petit are not clear',
    ],
    [
      'what is so already',
      [{ name: 'Paul Petit', roles: ['Déclarant'] }],
      'Nothing to change: Paul Petit is on the referee list already, as asked.',
    ],
  ])('%s', async (_case, people, words) => {
    expect(await refused(people)).toContain(words);
  });

  it('somebody with assignments while the referees are locked, by name', async () => {
    qualifications.checkRemoveReferee.mockRejectedValue(refereeBoardLocked());
    expect(await refused([{ name: 'Marc Roux', takeOff: true }])).toBe(
      'The referees are locked, and they have assignments: Marc Roux. Unlock the referees first, with draft_referee_unlock or in MyClash.',
    );
  });

  it('a person whose name cannot be shown is asked in MyClash', async () => {
    const { rows } = world.tables['persons'] as { rows: SupabaseRow[] };
    world.tables['persons'] = {
      rows: rows.map((row) =>
        row['global_person_id'] === LEO ? { ...row, family_name: 'leo@example.com' } : row,
      ),
    };
    expect(await refused([{ name: 'Léo leo@example.com' }])).toContain(
      'Change them on the Referees page',
    );
  });
});
