import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { ImportEntriesService } from './import-entries.service';

/** The people of a roster import enter Tournaments (UX U21). */
const EVENT = 'ev-1';
const TOURNAMENTS = [
  {
    id: 't-ls',
    event_id: EVENT,
    name: 'Longsword Open',
    slug: 'longsword-open',
    entrant_kind: 'individual',
  },
  {
    id: 't-epee',
    event_id: EVENT,
    name: 'Épée féminine',
    slug: 'epee',
    entrant_kind: 'individual',
  },
  { id: 't-team', event_id: EVENT, name: 'Team Sabre', slug: 'team-sabre', entrant_kind: 'team' },
];
const person = (personId: string, tournaments?: string, line = 2) => ({
  ...{ personId, name: personId, line },
  tournaments,
});

function world(over: { status?: string; registrations?: Array<Record<string, unknown>> } = {}) {
  const db = mockSupabase({
    tournaments: { rows: TOURNAMENTS },
    registrations: { rows: over.registrations ?? [] },
    events: { rows: [{ id: EVENT, status: over.status ?? 'published' }] },
  });
  const create = vi.fn(async (_tournamentId: string, _dto: { personId: string }) => ({}));
  const service = new ImportEntriesService(db as never, { create } as never);
  return { db, create, service };
}
const created = (create: ReturnType<typeof world>['create']) =>
  create.mock.calls.map(([tournament, { personId }]) => `${personId} > ${tournament}`);

describe('the people of an import, entered in Tournaments', () => {
  it('go where their row says, by name or address, without case or accents', async () => {
    const { service, create } = world();
    const report = await service.enter(
      EVENT,
      [
        person('ana', 'longsword open | EPEE FEMININE'),
        person('bo', 'longsword-open'),
        person('cy'),
      ],
      null,
    );
    expect(created(create)).toEqual(['ana > t-ls', 'ana > t-epee', 'bo > t-ls']);
    expect(report).toEqual({
      entered: [
        { tournamentId: 't-ls', tournament: 'Longsword Open', count: 2 },
        { tournamentId: 't-epee', tournament: 'Épée féminine', count: 1 },
      ],
      notEntered: [],
    });
  });

  it('all go in the one chosen for the file', async () => {
    const { service, create } = world();
    await service.enter(EVENT, [person('ana'), person('bo')], 't-epee');
    expect(created(create)).toEqual(['ana > t-epee', 'bo > t-epee']);
  });

  it('are left as they are when they are in it already, and entered once when named twice', async () => {
    const registrations = [
      { id: 'r-1', tournament_id: 't-ls', person_id: 'ana', status: 'registered' },
    ];
    const { service, create, db } = world({ registrations });
    const report = await service.enter(
      EVENT,
      [person('ana', 'Longsword Open'), person('bo', 'Longsword Open|longsword open')],
      null,
    );
    expect(created(create)).toEqual(['bo > t-ls']);
    expect(report.notEntered).toEqual([]);
    expect(selectsFor(db.from, 'registrations')[0]).toBe('id, tournament_id, person_id, status');
  });

  it('are said when they withdrew, or wait for a seat: the file asks for something else', async () => {
    const registrations = ['withdrawn', 'waitlist', 'confirmed'].map((status) => ({
      ...{ id: status, tournament_id: 't-ls', person_id: status, status },
    }));
    const { service, create } = world({ registrations });
    const people = registrations.map(({ id }) => person(id, 'Longsword Open'));
    const report = await service.enter(EVENT, people, null);
    expect(create).not.toHaveBeenCalled();
    expect(report.notEntered.map((r) => [r.name, r.reason])).toEqual([
      ['withdrawn', 'entry_not_active'],
      ['waitlist', 'entry_not_active'],
    ]);
  });

  it('are said, by their line, when the name is unknown, a team one, or it is full', async () => {
    const { service, create } = world();
    create.mockRejectedValueOnce(new ConflictException({ reason: 'tournament_full' }));
    create.mockRejectedValueOnce(new Error('down'));
    const report = await service.enter(
      EVENT,
      [
        person('ana', 'Longsword Open', 2),
        person('bo', 'Longsword Open', 3),
        person('cy', 'Messer|Team Sabre', 4),
        person('di', 'Longsword Open', 5),
      ],
      null,
    );
    expect(report.notEntered.map((r) => [r.line, r.reason, r.value])).toEqual([
      [2, 'tournament_full', 'Longsword Open'],
      [3, 'not_entered', 'Longsword Open'],
      [4, 'tournament_unknown', 'Messer'],
      [4, 'tournament_is_team', 'Team Sabre'],
    ]);
    // One that fails never stops the rest.
    expect(report.entered).toEqual([
      { tournamentId: 't-ls', tournament: 'Longsword Open', count: 1 },
    ]);
  });

  it('enter nothing once the Event is over', async () => {
    const { service, create } = world({ status: 'completed' });
    const report = await service.enter(EVENT, [person('ana', 'Longsword Open')], null);
    expect(create).not.toHaveBeenCalled();
    expect(report.notEntered).toMatchObject([{ reason: 'not_entered' }]);
  });
});

describe('the choice for the whole file, before a row is written', () => {
  it('is an individual Tournament of this Event that is not over', async () => {
    const { service } = world();
    await expect(service.assertMayEnter(EVENT, 't-ls')).resolves.toBeUndefined();
    await expect(service.assertMayEnter(EVENT, 't-team')).rejects.toThrow('individual tournament');
    await expect(service.assertMayEnter(EVENT, 'elsewhere')).rejects.toThrow(
      'individual tournament',
    );
    await expect(
      world({ status: 'completed' }).service.assertMayEnter(EVENT, 't-ls'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('the names the preview warns of', () => {
  it('are those no individual Tournament has, each once', async () => {
    const { service, db } = world();
    const cells = ['Longsword Open|Messer', 'messer|Team Sabre', undefined, 'Messer'];
    await expect(service.unknownNames(EVENT, cells)).resolves.toEqual([
      'Messer',
      'messer',
      'Team Sabre',
    ]);
    db.from.mockClear();
    await expect(service.unknownNames(EVENT, [undefined])).resolves.toEqual([]);
    expect(db.from).not.toHaveBeenCalled();
  });
});
