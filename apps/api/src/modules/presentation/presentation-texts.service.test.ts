import { NotFoundException } from '@nestjs/common';
import { shownPresentationText } from '@myclash/types/presentation';
import { describe, expect, it, vi } from 'vitest';
import { failCall, LOST } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type SupabaseRow,
  writesTo,
} from '../../common/testing/supabase-chain';
import { ANNA, HIDDEN, KNOWN_PROFILES, profile } from './presentation-content.fixtures';
import { PresentationTextsService } from './presentation-texts.service';

/** The organiser's list of the small texts, and what each of its three presses writes (ruling 1825). */

const EVENT = 'ev-open';
const MARIE = 'u-marie';

/** `format_json` null is the default format: pools, then a single elimination. */
const LONGSWORD: SupabaseRow = {
  id: 't-longsword',
  event_id: EVENT,
  name: 'Longsword Open',
  presentation_from: 'finals',
  entrant_kind: 'individual',
  format_json: null,
};
const POOLS_ONLY = { poolRounds: 1, ranking: 'last-round', cuts: [], ending: 'none' };

const person = (over: SupabaseRow = {}) => ({
  given_name: 'Anna',
  family_name: 'Verdier',
  presentation_text: null,
  presentation_text_hidden: false,
  clubs: { name: 'Lyon Longsword' },
  global_persons: profile(ANNA),
  ...over,
});
const entry = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id: `r-${id}`,
  tournament_id: 't-longsword',
  person_id: `p-${id}`,
  status: 'registered',
  persons: person(),
  ...over,
});

function over(tournaments: SupabaseRow[], registrations: SupabaseRow[]) {
  const db = mockSupabase({
    ...KNOWN_PROFILES,
    tournaments: { rows: tournaments },
    registrations: { rows: registrations },
  });
  return { db, service: new PresentationTextsService(db as never) };
}
const list = (tournaments: SupabaseRow[], registrations: SupabaseRow[]) =>
  over(tournaments, registrations).service.list(EVENT);

describe('the list: one row a Fighter', () => {
  it('says who, from which school, in which Tournaments, and the two texts', async () => {
    const { db, service } = over([LONGSWORD], [entry('anna')]);

    expect(await service.list(EVENT)).toEqual([
      {
        personId: 'p-anna',
        name: 'Anna Verdier',
        clubName: 'Lyon Longsword',
        tournamentNames: ['Longsword Open'],
        profileText: 'Never late.',
        eventText: null,
        source: 'profile',
      },
    ]);

    // The double hands back every column whatever is asked: the projections are held here.
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      'id, name, presentation_from, entrant_kind, format_json',
    ]);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([['event_id', EVENT]]);
    // Read page after page: the same select each time.
    expect([...new Set(selectsFor(db.from, 'registrations'))]).toEqual([
      'id, tournament_id, person_id, persons!inner(given_name, family_name, presentation_text, ' +
        'presentation_text_hidden, clubs(name), global_persons(id, presentation_text, deleted_at, ' +
        'merged_into_id, account_deleted_at))',
    ]);
  });

  it('asks who may be known of the profiles with a text alone', async () => {
    const silent = person({ global_persons: profile('gp-silent', { presentation_text: null }) });
    const { db, service } = over([LONGSWORD], [entry('anna'), entry('2', { persons: silent })]);
    await service.list(EVENT);
    expect(filtersFor(db.from, 'global_persons', 'in')).toEqual([['id', [ANNA]]]);
  });

  it.each([
    ['nothing of its own', {}, 'profile', 'Never late.'],
    ['the organiser’s text', { presentation_text: 'Champion 2025.' }, 'event', 'Champion 2025.'],
    ['hidden', { presentation_text_hidden: true }, 'hidden', null],
    [
      'hidden, over the organiser’s text',
      { presentation_text: 'Champion 2025.', presentation_text_hidden: true },
      'hidden',
      null,
    ],
    ['no profile at all', { global_persons: null }, 'profile', null],
    // The TV says nothing of a profile the public cannot open, so the list promises nothing of it.
    ['a profile hidden from the public', { global_persons: profile(HIDDEN) }, 'profile', null],
    [
      'an erased profile',
      { global_persons: profile(ANNA, { account_deleted_at: '2026-12-01T00:00:00Z' }) },
      'profile',
      null,
    ],
    [
      'a hidden profile, and the organiser’s text',
      { global_persons: profile(HIDDEN), presentation_text: 'Champion 2025.' },
      'event',
      'Champion 2025.',
    ],
  ] as const)('%s', async (_name, held, source, shown) => {
    const [row] = await list([LONGSWORD], [entry('anna', { persons: person(held) })]);
    expect(row!.source).toBe(source);
    expect(shownPresentationText(row!)).toBe(shown);
  });

  it('keeps the organiser’s text of a hidden row, to find it again', async () => {
    const held = { presentation_text: 'Champion 2025.', presentation_text_hidden: true };
    const [row] = await list([LONGSWORD], [entry('anna', { persons: person(held) })]);
    expect(row!.eventText).toBe('Champion 2025.');
  });

  it('names a Fighter of two Tournaments once, and lists by family name, then given name', async () => {
    const sabre = { ...LONGSWORD, id: 't-sabre', name: 'Sabre' };
    const named = (given_name: string, family_name: string) => ({
      persons: person({ given_name, family_name, clubs: null }),
    });
    const rows = await list(
      [LONGSWORD, sabre],
      [
        entry('1', named('Zoé', 'Marchand')),
        entry('2', named('Anna', 'Verdier')),
        entry('3', named('Chloé', 'Marchand')),
        entry('4', { ...named('Anna', 'Verdier'), person_id: 'p-2', tournament_id: 't-sabre' }),
        entry('5', named('Bruno', 'Élan')),
      ],
    );
    expect(rows.map((row) => [row.name, row.tournamentNames])).toEqual([
      ['Bruno Élan', ['Longsword Open']],
      ['Chloé Marchand', ['Longsword Open']],
      ['Zoé Marchand', ['Longsword Open']],
      ['Anna Verdier', ['Longsword Open', 'Sabre']],
    ]);
    expect(rows[0]!.clubName).toBeNull();
  });
});

describe('the list: whose bouts can be presented', () => {
  it('takes who is registered or checked in, not the waiting list nor who left', async () => {
    const all = ['registered', 'checked_in', 'waitlist', 'withdrawn', 'disqualified'];
    const rows = await list(
      [LONGSWORD],
      all.map((status) => entry(status, { status })),
    );
    expect(rows.map((row) => row.personId).sort()).toEqual(['p-checked_in', 'p-registered']);
  });

  it.each<[string, SupabaseRow, number]>([
    ['the setting off', { presentation_from: 'off' }, 0],
    ['from the quarter-finals', { presentation_from: 'quarters' }, 1],
    ['a format with no bracket', { format_json: POOLS_ONLY }, 0],
    ['a double elimination', { format_json: { ...POOLS_ONLY, ending: 'double_elim' } }, 1],
    ['a team Tournament', { entrant_kind: 'team' }, 0],
    ['another Event', { event_id: 'ev-other' }, 0],
    // It may hold a bracket all the same: better one row too many than a text nobody checked.
    ['a format that cannot be read', { format_json: { poolRounds: 'x' } }, 1],
  ])('%s: %#', async (_name, tournament, count) => {
    expect(await list([{ ...LONGSWORD, ...tournament }], [entry('anna')])).toHaveLength(count);
  });

  it('reads no Registration when no Tournament presents a bout', async () => {
    const { db, service } = over([{ ...LONGSWORD, presentation_from: 'off' }], []);
    expect(await service.list(EVENT)).toEqual([]);
    expect(queriedTables(db.from)).toEqual(['tournaments']);
  });

  it('nor is a lost read of who may be known: read as nobody, it would hide a text', async () => {
    const { db, service } = over([LONGSWORD], [entry('anna')]);
    failCall(db.from, { table: 'global_persons', verb: 'select' });
    await expect(service.list(EVENT)).rejects.toThrow('profile read failed');
  });

  it.each(['tournaments', 'registrations'])(
    'a lost read of %s is a fault, never a short list',
    async (table) => {
      quietFailedCalls();
      const { db, service } = over([LONGSWORD], [entry('anna')]);
      failCall(db.from, { table, verb: 'select' });
      const thrown = await service.list(EVENT).catch((error: unknown) => error);
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).not.toContain(LOST.error.message);
    },
  );
});

describe('a press of the organiser', () => {
  function held(rows: SupabaseRow[] = [{ id: 'p-anna' }]) {
    const db = mockSupabase({
      persons: { rows },
      audit_log: { data: null, error: null },
    });
    return { db, service: new PresentationTextsService(db as never) };
  }

  it.each([
    [
      'a text for this Event',
      { source: 'event', text: 'Champion 2025.' },
      { presentation_text: 'Champion 2025.', presentation_text_hidden: false },
    ],
    // The Event's text is not in the write: it stays stored.
    ['Hide', { source: 'hidden' }, { presentation_text_hidden: true }],
    [
      'the profile’s text again',
      { source: 'profile' },
      { presentation_text: null, presentation_text_hidden: false },
    ],
  ] as const)('%s writes the Event’s Person alone', async (_name, choice, written) => {
    const { db, service } = held();

    await service.choose('p-anna', choice, MARIE);

    expect(writesTo(db, 'persons').map(({ row }) => row)).toEqual([
      { ...written, updated_at: expect.any(String) },
    ]);
    expect(filtersFor(db.from, 'persons', 'eq')).toEqual([['id', 'p-anna']]);
    // Never the Fighter's own text: no other table is written but the audit log.
    expect([...new Set(db.writes.map((write) => write.table))].sort()).toEqual([
      'audit_log',
      'persons',
    ]);
  });

  it.each([
    { source: 'event', text: 'Champion 2025.' },
    { source: 'hidden' },
    { source: 'profile' },
  ] as const)('is in the audit log, with no text: %j', async (choice) => {
    const { db, service } = held();
    await service.choose('p-anna', choice, MARIE);
    expect(writesTo(db, 'audit_log').map(({ row }) => row)).toEqual([
      {
        actor_user_id: MARIE,
        action: 'person.presentation_text',
        entity_type: 'person',
        entity_id: 'p-anna',
        payload_json: { source: choice.source },
      },
    ]);
  });

  it('on a Person deleted since is not found, and leaves no audit line', async () => {
    const { db, service } = held([]);
    await expect(service.choose('p-anna', { source: 'hidden' }, MARIE)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(writesTo(db, 'audit_log')).toEqual([]);
  });

  it('a lost write is a fault, and leaves no audit line', async () => {
    quietFailedCalls();
    const { db, service } = held();
    failCall(db.from, { table: 'persons', verb: 'update' });
    await expect(service.choose('p-anna', { source: 'hidden' }, MARIE)).rejects.toBeInstanceOf(
      Error,
    );
    expect(writesTo(db, 'audit_log')).toEqual([]);
  });

  it('stands when its audit line is lost, and the log says so', async () => {
    const { db, service } = held();
    failCall(db.from, { table: 'audit_log', verb: 'insert' });
    const warned = vi
      .spyOn((service as unknown as { logger: { warn: () => void } }).logger, 'warn')
      .mockImplementation(() => undefined);
    await expect(service.choose('p-anna', { source: 'hidden' }, MARIE)).resolves.toBeUndefined();
    expect(warned).toHaveBeenCalledTimes(1);
  });
});
