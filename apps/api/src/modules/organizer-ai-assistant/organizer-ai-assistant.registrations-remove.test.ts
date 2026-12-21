import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { refereeBoardLocked } from '../referees/referee-lock';
import { registrationInForfeit } from '../registrations/registration-forfeits';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import {
  mockForceDeleteRegistration,
  resetHarness,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';
import { person, tables, tournament, yesTo } from './organizer-ai-assistant.registrations.fixtures';
import {
  DRAFTS,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';

/**
 * `unregister` in the draft engine (slice S6, ruling 1061): Marie's draft takes Léa, Tom and Ana out of
 * the Longsword Open. Léa and Tom meet in one of their bouts, so three go in all, not four. The owner
 * ("Unassign from") is a double: its checks are `assignments.force-delete-check.test.ts`'s.
 */
const rid = (n: number) => `e0000000-0000-4000-8000-00000000000${n}`;
const [LEA, TOM, ANA] = [rid(1), rid(2), rid(3)] as [string, string, string];
const ACTION = {
  kind: 'unregister',
  tournamentId: TOURNAMENT_1,
  name: 'Longsword Open',
  entrants: [
    { registrationId: LEA, name: 'Léa Roux', bouts: 2 },
    { registrationId: TOM, name: 'Jean Martin', club: 'Lyon AMHE', bouts: 2 },
    { registrationId: ANA, name: 'Ana Costa', bouts: 0 },
  ],
  bouts: 3,
};
const inIt = (id: string, who: SupabaseRow, tournament_id = TOURNAMENT_1): SupabaseRow => ({
  id,
  tournament_id,
  persons: who,
});
const jean = (club: string | null) => ({
  ...person('p-2', 'Jean', 'Martin'),
  clubs: club ? { name: club } : null,
});
const ENTRIES = [
  inIt(LEA, person('p-1', 'Léa', 'Roux')),
  inIt(TOM, jean('Lyon AMHE')),
  inIt(ANA, person('p-3', 'Ana', 'Costa')),
];
const REST = ENTRIES.slice(1);

/** The bouts not yet fought of each, as the owner's check finds them. */
const BOUTS: Record<string, string[]> = { [LEA]: ['m-1', 'm-2'], [TOM]: ['m-2', 'm-3'], [ANA]: [] };
const CHECK = { checkOnly: true };
type Answer = (id: string) => Promise<string[]>;
/** The owner: what it answers with `checkOnly`, and what its delete does. */
function owner({ check, take }: { check?: Answer; take?: Answer } = {}) {
  const found: Answer = async (id) => BOUTS[id]!;
  mockForceDeleteRegistration.mockImplementation((id: string, options?: { checkOnly?: boolean }) =>
    (options?.checkOnly ? (check ?? found) : (take ?? found))(id),
  );
}
/** One person's answer of the owner; the others as found. */
const but =
  (who: string, cause: unknown): Answer =>
  async (id) => {
    if (id === who) throw cause;
    return BOUTS[id]!;
  };
/** Who the owner was asked to take out for real, in order. */
const taken = () =>
  mockForceDeleteRegistration.mock.calls.filter(([, options]) => !options).map(([id]) => id);

const yes = (over: Record<string, TableSeed> = {}, action: object = ACTION) =>
  yesTo(action, { registrations: { rows: ENTRIES }, ...over }, 'registrations_remove');

const started = () =>
  new ConflictException({
    code: 'registration_has_started_bouts',
    message: `Cannot force-delete registration ${LEA}: blocking matches in status M01 (completed).`,
    blockingMatches: [],
  });

beforeEach(() => {
  resetHarness();
  mockForceDeleteRegistration.mockReset();
  owner();
});
afterEach(() => vi.restoreAllMocks());

describe('the save of an unregister draft', () => {
  it('is ready, and words who goes, their club when it was shown, and the bouts', async () => {
    seededWith(tables(), []);
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [ACTION], {
      source: 'mcp',
    });
    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'unregister',
        tournament: 'Longsword Open',
        entrants: [
          { name: 'Léa Roux', bouts: 2 },
          { name: 'Jean Martin', club: 'Lyon AMHE', bouts: 2 },
          { name: 'Ana Costa', bouts: 0 },
        ],
        bouts: 3,
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  const of = (...entrants: unknown[]) => ({ ...ACTION, entrants });
  const one = ACTION.entrants[0]!;
  it.each([
    ['nobody', of(), 'A removal draft takes somebody out'],
    ['21 people', of(...Array(21).fill(one)), 'At most 20 people in one draft'],
    ['a person by name', of({ ...one, registrationId: 'Léa Roux' }), 'Person 1 is nobody of the'],
    ['what is no person', of(one, 'Léa'), 'Person 2 is nobody of the Tournament'],
    ['an address as a name', of({ ...one, name: 'lea@example.com' }), 'Person 1 has no name'],
    ['an address as a club', of({ ...one, club: 'lea@example.com' }), 'Person 1 has a club that'],
    ['a person with no count', of({ ...one, bouts: -1 }), 'Person 1 must hold how many bouts'],
    ['one person twice', of(one, one), 'Nobody is taken out twice in one draft'],
    ['no count in all', { ...ACTION, bouts: undefined }, 'must hold how many bouts go'],
    ['no name of the Tournament', { ...ACTION, name: '' }, 'must hold the name the Tournament had'],
    ['no Tournament', { ...ACTION, tournamentId: undefined }, 'names its Tournament'],
  ])('refuses %s: saved failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action, tables());
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
    expect(errors.join()).not.toContain('@');
  });
});

describe('the Apply of an unregister draft, before its claim', () => {
  const changed = { code: 'event_changed', message: EVENT_CHANGED };
  // The owner's 404 names the id: it is never asked about somebody who is not in the Tournament.
  it.each<[string, Record<string, TableSeed>]>([
    ['the Tournament is gone', { tournaments: { rows: [] } }],
    [
      'the Tournament is another Event’s',
      { tournaments: { rows: [tournament({ event_id: 'event-2' })] } },
    ],
    ['it is renamed', { tournaments: { rows: [tournament({ name: 'Sabre Open' })] } }],
    [
      'it is a team Tournament now',
      { tournaments: { rows: [tournament({ entrant_kind: 'team' })] } },
    ],
    ['it is over', { tournaments: { rows: [tournament({ status: 'completed' })] } }],
    ['somebody left it', { registrations: { rows: REST } }],
    [
      'an entry is another Tournament’s',
      { registrations: { rows: [inIt(LEA, person('p-1', 'Léa', 'Roux'), 't-2'), ...REST] } },
    ],
    [
      'somebody is renamed',
      { registrations: { rows: [inIt(LEA, person('p-1', 'Léa', 'Blanc')), ...REST] } },
    ],
    [
      'somebody has another club than the one shown',
      { registrations: { rows: [ENTRIES[0]!, inIt(TOM, jean('Salle Test')), ENTRIES[2]!] } },
    ],
  ])('refuses when %s, and asks the owner nothing', async (_what, over) => {
    const { db, apply } = yes(over);
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(db.writes).toEqual([]);
    expect(mockForceDeleteRegistration).not.toHaveBeenCalled();
  });

  it.each<[string, Answer]>([
    // Léa and Tom do not meet any more: one fewer for her, and as many in all.
    ['a person has another number of bouts', async (id) => (id === LEA ? ['m-1'] : BOUTS[id]!)],
    // Or each has another one instead: as many each, and one more in all.
    [
      'as many each, another number in all',
      async (id) => (id === TOM ? ['m-3', 'm-4'] : BOUTS[id]!),
    ],
    [
      'somebody left since their entry was read',
      but(ANA, new NotFoundException(`${ANA} not found`)),
    ],
  ])('refuses when %s', async (_what, check) => {
    owner({ check });
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(db.writes).toEqual([]);
    expect(taken()).toEqual([]);
  });

  it.each([
    [
      'registration_has_started_bouts',
      started(),
      'They fight or referee in a bout of this Tournament that has started or ended: Jean Martin (Lyon AMHE). ' +
        'Withdraw them in MyClash, if they are not out already: the results stay.',
    ],
    [
      'registration_in_forfeit',
      registrationInForfeit(),
      'A forfeit of this Tournament names them: Jean Martin (Lyon AMHE). It stays in the results. Withdraw ' +
        'them in MyClash, if they are not out already.',
    ],
    [
      'referee_board_locked',
      refereeBoardLocked(),
      'The referees are locked, and a bout that would be deleted has some: Jean Martin (Lyon AMHE). Unlock ' +
        'the referees first, with draft_referee_unlock or in MyClash.',
    ],
  ])('refuses with %s in our words, by name and with no id', async (code, cause, message) => {
    owner({ check: but(TOM, cause) });
    const { db, apply } = yes();
    const refused = (await apply().catch((e: unknown) => e)) as ConflictException;
    expect(refused).toBeInstanceOf(ConflictException);
    expect(refused.getResponse()).toEqual({ code, message });
    expectNoRawIds(message);
    expect(db.writes).toEqual([]);
    expect(taken()).toEqual([]);
  });

  it.each([
    ['another conflict', new ConflictException({ code: 'x', message: 'x' })],
    ['a fault', new OwnWordsError('the read of matches: connection_failure')],
  ])('lets %s of the owner through: it is not ours to word', async (_what, cause) => {
    owner({ check: but(TOM, cause) });
    const { db, apply } = yes();
    await expect(apply()).rejects.toBe(cause);
    expect(db.writes).toEqual([]);
  });

  it('reads the Tournament by its Event, and the entries by the Tournament', async () => {
    const { db, apply } = yes();
    await apply();
    expect(filtersFor(db.from, 'tournaments', 'eq')).toContainEqual(['event_id', EVENT]);
    // Twice: before the claim, and again at the write.
    expect(selectsFor(db.from, 'registrations')).toEqual(
      Array(2).fill('id, persons ( id, given_name, family_name, clubs ( name ) )'),
    );
    expect(filtersFor(db.from, 'registrations', 'eq')).toEqual(
      Array(2).fill(['tournament_id', TOURNAMENT_1]),
    );
    expect(filtersFor(db.from, 'registrations', 'in')).toEqual(
      Array(2).fill(['id', [LEA, TOM, ANA]]),
    );
    expect(mockForceDeleteRegistration.mock.calls.slice(0, 3)).toEqual([
      [LEA, CHECK],
      [TOM, CHECK],
      [ANA, CHECK],
    ]);
  });

  it('a failed read of the entries is a fault, and nobody is taken out', async () => {
    quietFailedCalls();
    const { db, apply } = yes({
      registrations: { data: null, error: { message: 'x', code: '08006' } },
    });
    await expect(apply()).rejects.toThrow('the read of registrations: connection_failure (08006)');
    expect(db.writes).toEqual([]);
  });
});

describe('the Apply of an unregister draft', () => {
  it('takes each out through the owner, in the order given, and answers by name', async () => {
    const { db, apply } = yes();
    const { report } = await apply();
    expect(taken()).toEqual([LEA, TOM, ANA]);
    expect(report).toEqual({
      done: ['Léa Roux', { name: 'Jean Martin', club: 'Lyon AMHE' }, 'Ana Costa'],
      skipped: [],
      notSaved: [],
    });
    expectNoRawIds(report);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
  });

  // Review M6: nothing leaves the list after its first delete.
  it.each([
    ['a 404', new NotFoundException(`Registration ${TOM} not found`)],
    ['a bout started in between', started()],
    ['a fault', new OwnWordsError('the write of registrations: connection_failure')],
    ['a 400', new BadRequestException('not linked')],
  ])('%s in the middle is one person’s: the next one goes on', async (_what, cause) => {
    const logged = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    owner({ take: but(TOM, cause) });
    const { db, apply } = yes();
    const { report } = await apply();
    expect(report).toEqual({
      done: ['Léa Roux', 'Ana Costa'],
      skipped: [],
      notSaved: [{ name: 'Jean Martin', club: 'Lyon AMHE' }],
    });
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/^person 2 of the list not taken/));
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Martin');
  });

  it('closes the draft when a bout starts between the two checks: nobody is taken out', async () => {
    let asked = 0;
    owner({ check: async (id) => (++asked > 3 ? but(TOM, started())(id) : BOUTS[id]!) });
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(taken()).toEqual([]);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([
      { status: 'applied' },
      { status: 'failed' },
    ]);
  });
});
