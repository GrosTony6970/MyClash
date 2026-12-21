import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import {
  checkPoolCrew,
  getPoolMatchRoleConfig,
  JEAN,
  PAUL,
  refereeTables,
  role,
} from '../../organizer-ai-assistant/referee-drafts.fixtures';
import type { PlaceCheck, PoolCrewCheck } from '../../referees/pool-crew-check';
import {
  assertOrgRole,
  bout,
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  id,
  M04,
  M05,
  resetWorld,
  savedDraft,
  sealedIn,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftPoolCrew, type AskedPlace, type DraftPoolCrewArgs } from './pool-crew-draft';

/**
 * `draft_pool_crew` (slice S8; rulings 1049, 1050, 1063.5). Marie tells Claude who referees Pool 2 of the
 * Longsword Open. The tool asks the referee board what it would do, saves ONE draft of the answer, and
 * nobody is on the Pool before her "yes".
 */
const POOL_2 = id(7);
const pool = (n: number, name: string) => ({
  id: id(n),
  name,
  sort_order: n - 6,
  phases: { tournament_id: TOURNAMENT },
  // The double matches a filter on an embed by its written name.
  'phases.tournament_id': TOURNAMENT,
});
const FINE = { level: 'fine', reasons: [] };
const verdict = (level: 'discouraged' | 'impossible', ...codes: string[]) => ({
  level,
  reasons: codes.map((code) => ({
    code,
    level,
    against: { kind: 'match', id: id(50), label: 'Sabre Open · Pool 1' },
  })),
});
const place = (skill: string, personId: string | null, over: object = {}): PlaceCheck =>
  ({
    role: skill,
    personId,
    verdict: personId ? FINE : null,
    leaving: [],
    own: [],
    nobodyOn: [],
    unchanged: false,
    ...over,
  }) as PlaceCheck;
const answers = (places: PlaceCheck[], over: Partial<PoolCrewCheck> = {}) =>
  checkPoolCrew.mockResolvedValue({
    locked: false,
    started: false,
    sharesARole: false,
    onePlace: [],
    uncheckedFighters: false,
    bouts: 2,
    places,
    ...over,
  });

const PAUL_DIRECTS: AskedPlace = { role: 'declarant', referee: { name: 'Paul Petit' } };

function run(places: AskedPlace[], over: Partial<DraftPoolCrewArgs> = {}) {
  const h = harness();
  const args = { event: 'fal-2026', tournament: 'longsword-open', pool: 'pool 2', places, ...over };
  return { h, result: draftPoolCrew(args, caller, h.deps) };
}

/** The tool's refusal, checked to hold neither an id nor an address, with nothing saved. */
async function refused(places: AskedPlace[], over: Partial<DraftPoolCrewArgs> = {}) {
  const { h, result } = run(places, over);
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}

beforeEach(() => {
  resetWorld();
  world.matches = [M04, M05].map((match, n) =>
    bout({
      id: match,
      match_number_label: `M0${n + 4}`,
      phases: {
        config_json: {},
        tournaments: { weapon: 'longsword', name: 'Longsword Open', event_id: EVENT },
      },
    }),
  );
  world.tables = {
    ...refereeTables(EVENT),
    pools: { rows: [pool(7, 'Pool 2'), pool(8, 'Pool 3')] },
  };
  answers([place('director', PAUL)]);
});

describe('draft_pool_crew saves one draft', () => {
  it('of what the board answers, place by place, in the order given', async () => {
    answers([
      place('director', PAUL, {
        verdict: verdict('discouraged', 'rest'),
        leaving: [
          { personId: JEAN, bouts: 1 },
          // Somebody the Event does not know any more.
          { personId: id(99), bouts: 1 },
        ],
        own: [{ matchId: M04, keeps: [JEAN] }],
      }),
      place('table', null, { nobodyOn: [M04, M05] }),
    ]);
    const readable = [{ kind: 'set_pool_crew' }];
    createDraftFromAction.mockResolvedValue(savedDraft({ draftType: 'pool_crew', readable }));
    const { h, result } = run([PAUL_DIRECTS, { role: 'Table', referee: null }]);
    const answer = await result;

    const jean = { personId: JEAN, name: 'Jean Martin', club: 'Lyon AMHE' };
    expect(createDraftFromAction).toHaveBeenCalledExactlyOnceWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'set_pool_crew',
          tournamentId: TOURNAMENT,
          name: 'Longsword Open',
          poolId: POOL_2,
          pool: 'Pool 2',
          bouts: 2,
          places: [
            {
              role: { id: 'director', name: 'Déclarant' },
              referee: { personId: PAUL, name: 'Paul Petit' },
              leaving: [
                { ...jean, bouts: 1 },
                { personId: id(99), bouts: 1 },
              ],
              own: [{ bout: 'LSW-P2-M04', keeps: [jean] }],
              nobodyOn: [],
              warnings: [{ code: 'rest', label: 'Sabre Open · Pool 1' }],
            },
            {
              role: { id: 'table', name: 'Table' },
              referee: null,
              leaving: [],
              own: [],
              nobodyOn: ['LSW-P2-M04', 'LSW-P2-M05'],
              warnings: [],
            },
          ],
          unchanged: [],
          uncheckedFighters: false,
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
    expect(checkPoolCrew).toHaveBeenCalledExactlyOnceWith(EVENT, POOL_2, [
      { role: 'director', personId: PAUL },
      { role: 'table', personId: null },
    ]);
    expect(getPoolMatchRoleConfig).toHaveBeenCalledExactlyOnceWith(TOURNAMENT);
    expect(selectsFor(h.supabase.from, 'pools')[0]).toBe(
      'id, name, sort_order, phases!inner(tournament_id)',
    );
    expect(filtersFor(h.supabase.from, 'pools', 'eq')[0]).toEqual([
      'phases.tournament_id',
      TOURNAMENT,
    ]);
  });

  it('with the notice of a team MyClash cannot check, when the draft has it', async () => {
    createDraftFromAction.mockResolvedValue(savedDraft({ uncheckedFighters: true }));
    expect(await run([PAUL_DIRECTS]).result).toMatchObject({
      notice:
        'MyClash cannot check these Fighters: a seat may have no name, or a member no MyClash profile. ' +
        'If a referee fights for one of them, MyClash cannot see it. This notice blocks nothing.',
    });
  });

  it('lets a clear name a role of the Event whose place was taken out in Staffing (K5)', async () => {
    const roles = [
      { id: 'director', displayName: 'Déclarant' },
      { id: 'assessor', displayName: 'Assesseur' },
    ];
    getPoolMatchRoleConfig.mockResolvedValue({ roles, places: [['director', 'assessor']] });
    answers([place('table', null, { leaving: [{ personId: JEAN, bouts: 2 }] })]);
    createDraftFromAction.mockResolvedValue(savedDraft({ draftType: 'pool_crew', readable: [] }));
    await run([{ role: 'Table', referee: null }]).result;
    expect(checkPoolCrew).toHaveBeenCalledExactlyOnceWith(EVENT, POOL_2, [
      { role: 'table', personId: null },
    ]);
    expect(createDraftFromAction).toHaveBeenCalledOnce();
  });
});

describe('draft_pool_crew refuses, and saves nothing', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run([PAUL_DIRECTS]);
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
  });

  it('a caller who is no admin, an unknown Tournament and one that is over', async () => {
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await refused([PAUL_DIRECTS])).toBe(
      "Only the organisation's admins can make drafts at FAL 2026.",
    );
    expect(await refused([PAUL_DIRECTS], { tournament: 'sabre-open' })).toBe(
      'No Tournament "sabre-open" at FAL 2026 that you can see.',
    );
    world.tournamentStatus = 'completed';
    expect(await refused([PAUL_DIRECTS])).toBe(
      'This Tournament has ended or been archived: its referees no longer change.',
    );
    expect(checkPoolCrew).not.toHaveBeenCalled();
  });

  it('a Pool it does not find, or finds twice', async () => {
    expect(await refused([PAUL_DIRECTS], { pool: 'Pool 9' })).toBe(
      'No Pool "Pool 9" here. Its Pools: Pool 2, Pool 3.',
    );
    world.tables['pools'] = { rows: [pool(7, 'Gold'), pool(8, 'GOLD')] };
    expect(await refused([PAUL_DIRECTS], { pool: 'gold' })).toContain('Several Pools here');
    world.tables['pools'] = { rows: [] };
    expect(await refused([PAUL_DIRECTS])).toBe('This Tournament has no Pool yet.');
  });

  it('every problem of the places in one answer', async () => {
    const words = await refused([
      { role: 'Arbitre', referee: null },
      { role: 'Table', referee: { name: 'Paul Petit' } },
      { role: 'table', referee: { name: 'Paul Petit' } },
      { role: 'Assesseur', referee: { name: 'Anna Costa' } },
      { role: 'Déclarant', referee: { name: 'Jean Martin', club: 'Salle Test' } },
    ]);
    for (const said of [
      'No place for Arbitre in the Pools of this Tournament. They have: Déclarant, Assesseur, Table.',
      'Not on the referee list of FAL 2026: Anna Costa. Put them on it first with draft_referee_roster',
      'With another club on the referee list of FAL 2026: Jean Martin (Lyon AMHE).',
      'Without that role at the Event: Paul Petit (Table). Give it first with draft_referee_roster.',
      'Given twice: Table. Give each role once.',
      'In two places: Paul Petit. Give each person one place of the Pool.',
    ]) {
      expect(words).toContain(said);
    }
    expect(checkPoolCrew).not.toHaveBeenCalled();
  });

  it('an Impossible place in the checker’s words, every one of them, by name', async () => {
    world.tables['referee_qualifications'] = {
      rows: [role(EVENT, PAUL, 'director'), role(EVENT, JEAN, 'table')],
    };
    answers([
      place('director', PAUL, {
        verdict: verdict('impossible', 'fights_overlap', 'teaches_overlap'),
      }),
      place('table', JEAN, { verdict: verdict('impossible', 'outside_availability') }),
    ]);
    const words = await refused([
      PAUL_DIRECTS,
      { role: 'Table', referee: { name: 'Jean Martin', club: 'Lyon AMHE' } },
    ]);
    expect(words).toContain('Paul Petit cannot take Déclarant in Pool 2: fights at the same time');
    expect(words).toContain('teaches a Workshop at the same time');
    expect(words).toContain(
      'Jean Martin (Lyon AMHE) cannot take Table in Pool 2: outside their declared availability.',
    );
  });

  it('an Impossible place against a name that holds an address: the reason, without it', async () => {
    const fights = verdict('impossible', 'fights_overlap');
    fights.reasons[0]!.against.label = 'me@example.com · Pool 1';
    answers([place('director', PAUL, { verdict: fights })]);
    // `refused` checks that no address is said.
    expect(await refused([PAUL_DIRECTS])).toContain('fights at the same time');
  });

  it.each<[string, Partial<PoolCrewCheck>, string]>([
    ['the lock', { locked: true }, 'Referee assignments are locked at this Event.'],
    [
      'a Pool that has started',
      { started: true },
      'Pool 2 has started: its referees change bout by bout',
    ],
    ['two places of one role', { sharesARole: true }, 'on the Referees page of MyClash'],
  ])('%s', async (_what, over, words) => {
    answers([place('director', PAUL)], over);
    expect(await refused([PAUL_DIRECTS])).toContain(words);
  });

  it('two roles of one place, and the places it lists say which roles are one', async () => {
    const roles = [
      { id: 'director', displayName: 'Déclarant' },
      { id: 'assessor', displayName: 'Assesseur' },
      { id: 'gone', displayName: '' },
    ];
    const places = [['director', 'assessor'], ['gone']];
    getPoolMatchRoleConfig.mockResolvedValue({ roles, places });
    answers([place('assessor', null), place('director', PAUL)], {
      onePlace: [['assessor', 'director']],
    });
    expect(await refused([{ role: 'Assesseur', referee: null }, PAUL_DIRECTS])).toBe(
      'One place of Pool 2 takes Assesseur or Déclarant: give one of them.',
    );
    // Somebody given a role no place takes; a role the Event does not have, even to clear.
    expect(await refused([{ role: 'Table', referee: { name: 'Paul Petit' } }])).toBe(
      'No place for Table in the Pools of this Tournament. They have: Déclarant or Assesseur.',
    );
    expect(await refused([{ role: 'Arbitre', referee: null }])).toBe(
      'No place for Arbitre in the Pools of this Tournament. They have: Déclarant or Assesseur.',
    );
  });

  it('what is so already', async () => {
    answers([place('director', PAUL, { unchanged: true, verdict: verdict('impossible', 'rest') })]);
    expect(await refused([PAUL_DIRECTS])).toBe(
      'Nothing to change: the referees of Pool 2 are so already.',
    );
  });
});
