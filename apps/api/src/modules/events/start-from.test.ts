import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { EventsService } from './events.service';
import { COPIED_COLUMNS, NEVER_COPIED_COLUMNS } from './start-from';

/** "Start from another Tournament" (ruling 1886): what the new one takes, and what it never does. */
const SOURCE_ID = '11111111-1111-4111-8111-111111111111';
const LONGSWORD: Record<string, unknown> = {
  ...{
    id: SOURCE_ID,
    event_id: 'e-old',
    slug: 'longsword',
    name: 'Longsword',
    weapon: 'Longsword',
  },
  ...{ color: 'red', logo_url: 'https://logo.test/l.png', status: 'completed', sort_order: 4 },
  ...{ wizard_step: 3, ruleset_content_hash: 'h-old', results_withheld: true },
  ...{ created_at: '2025-01-01', updated_at: '2025-06-01' },
  ...{ entrant_kind: 'individual', team_default_size: null, blind_line_up: false, team_rules: [] },
  ...{ seat_weapons: [], armoury: null, max_participants: 48, max_waitlist: 10 },
  ...{ format_json: { card: 'pools' }, ruleset_code: 'custom_house', ruleset_version: '1.0.3' },
  ...{ ruleset_config: { winBonus: 4 }, scoring_config_json: { buttons: { clean: [] } } },
  ...{ lock_config_json: { autoLock: true }, penalty_ruleset_id: 'pen-1' },
  ...{ penalty_ruleset_version: '2.0.0', forfeit_rules: { injury: { score: 'keep' } } },
};
const role = (id: string, name = id, is_system = true, sort_order = 0) => ({
  referee_skills: { ...{ id, name, color: 'teal', description: null, is_system, sort_order } },
});
const VIDEO = role('custom-2025-video', 'Video judge', false);
const SLOTS = [
  {
    ...{ phase_type: 'pool', slot_index: 0, display_name: 'Head' },
    tournament_slot_allowed_skills: [role('referee'), role('head')],
  },
  {
    ...{ phase_type: 'bracket', slot_index: 0, display_name: null },
    tournament_slot_allowed_skills: [role('referee')],
  },
];

interface Call {
  table: string;
  verb: string;
  /** The body of a write, or the projection of a read. */
  what: unknown;
  filters: unknown[][];
}

/** The database, by table: every request is written down, and `answers` replies to it. */
function database(
  source: Record<string, unknown> | null,
  fails: string[] = [],
  /** What a read of these tables answers, in place of the usual. */
  reads: Record<string, unknown[]> = {},
) {
  const calls: Call[] = [];
  function reply({ table, verb, what, filters }: Call) {
    // The second page of a paged read.
    if (filters.some(([filter]) => filter === 'gt')) return { data: [], error: null };
    if (fails.includes(`${verb} ${table}`)) return { data: null, error: { message: 'down' } };
    if (verb === 'select' && reads[table]) return { data: reads[table], error: null };
    if (table === 'events' && what === 'id, name, start_date') return { data: EVENTS, error: null };
    if (table === 'events') return { data: { id: 'e1', organization_id: 'org-1' }, error: null };
    if (table === 'tournament_slot_config' && verb === 'select')
      return { data: SLOTS, error: null };
    if (table === 'tournament_slot_config') {
      const rows = what as Array<{ phase_type: string }>;
      return { data: rows.map((row) => ({ ...row, id: `slot-${row.phase_type}` })), error: null };
    }
    if (table === 'weapon_catalog')
      return { data: [{ name: 'Sabre' }, { name: 'Longsword' }], error: null };
    if (table !== 'tournaments') return { data: null, error: null };
    if (verb === 'insert') return { data: { id: 't-new', ...(what as object) }, error: null };
    if (what === 'id, name, event_id') return { data: TOURNAMENTS, error: null };
    return { data: String(what).startsWith('*') ? source : null, error: null };
  }
  const from = (table: string) => {
    const call: Call = { table, verb: 'select', what: null, filters: [] };
    calls.push(call);
    const chain: Record<string, unknown> = {
      select: (projection: string) => (call.verb === 'select' && (call.what = projection), chain),
      then: (resolve: (value: unknown) => unknown) => resolve(reply(call)),
      single: async () => reply(call),
      maybeSingle: async () => reply(call),
    };
    for (const verb of ['insert', 'delete', 'update'])
      chain[verb] = (body: unknown) => (Object.assign(call, { verb, what: body ?? null }), chain);
    for (const filter of ['eq', 'in', 'order', 'ilike', 'is', 'range', 'gt', 'limit'])
      chain[filter] = (...args: unknown[]) => (call.filters.push([filter, ...args]), chain);
    return chain;
  };
  return { from, calls };
}

const EVENTS = [
  { id: 'e-2027', name: 'Open 2027', start_date: '2027-05-01' },
  { id: 'e1', name: 'Open 2026', start_date: '2026-05-01' },
  { id: 'e-2025', name: 'Open 2025', start_date: '2025-05-01' },
];
const TOURNAMENTS = [
  { id: 't-a', name: 'Rapier', event_id: 'e-2025' },
  { id: 't-b', name: 'Sabre', event_id: 'e1' },
  { id: 't-c', name: 'Longsword', event_id: 'e1' },
  { id: 't-d', name: 'Longsword', event_id: 'e-2027' },
];

const assertOrgRole = vi.fn();
const stampTournamentContentHash = vi.fn();
function service(db: { from: unknown }) {
  const made = new EventsService(
    { service: db } as never,
    { assertOrgRole } as never,
    {} as never,
    createRulesetRegistry(),
  );
  Object.assign(made, { rulesetHash: { stampTournamentContentHash } });
  return made;
}
const create = (db: { from: unknown }, over: object = {}) =>
  service(db).createTournament(
    'e1',
    { name: 'Sabre', slug: 'sabre', weapon: null, startFrom: SOURCE_ID, ...over } as never,
    'u1',
  );
const inserted = (calls: Call[], table = 'tournaments') =>
  calls.find((call) => call.table === table && call.verb === 'insert')?.what;

const rolesWritten = (calls: Call[]) =>
  (inserted(calls, 'tournament_slot_allowed_skills') as Array<{ skill_id: string }>).map(
    (row) => row.skill_id,
  );

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('a Tournament that starts from another', () => {
  it('has every copied setting of the source, and nothing else of it', async () => {
    const { calls, ...db } = database(LONGSWORD);
    await create(db);
    const row = inserted(calls) as Record<string, unknown>;

    const pick = (from: Record<string, unknown>) =>
      Object.fromEntries(COPIED_COLUMNS.map((column) => [column, from[column]]));
    expect(pick(row)).toEqual(pick(LONGSWORD));
    const own = Object.fromEntries(
      Object.entries(row).filter(([column]) =>
        (NEVER_COPIED_COLUMNS as readonly string[]).includes(column),
      ),
    );
    expect(own).toEqual({
      ...{ event_id: 'e1', slug: 'sabre', name: 'Sabre', weapon: null, color: null },
      ...{ status: 'draft', wizard_step: null },
    });
    expect(stampTournamentContentHash).toHaveBeenCalledWith('t-new');
  });

  it('has the referee places of the source, with their skills', async () => {
    const { calls, ...db } = database(LONGSWORD);
    await create(db);
    const read = calls.find((c) => c.table === 'tournament_slot_config' && c.verb === 'select')!;
    expect(read.what).toBe(
      'phase_type, slot_index, display_name, tournament_slot_allowed_skills(referee_skills(id, name, color, description, is_system, sort_order))',
    );
    expect(read.filters).toEqual([['eq', 'tournament_id', SOURCE_ID]]);
    expect(inserted(calls, 'tournament_slot_config')).toEqual([
      { tournament_id: 't-new', phase_type: 'pool', slot_index: 0, display_name: 'Head' },
      { tournament_id: 't-new', phase_type: 'bracket', slot_index: 0, display_name: null },
    ]);
    expect(inserted(calls, 'tournament_slot_allowed_skills')).toEqual([
      { slot_config_id: 'slot-pool', skill_id: 'referee' },
      { slot_config_id: 'slot-pool', skill_id: 'head' },
      { slot_config_id: 'slot-bracket', skill_id: 'referee' },
    ]);
  });

  it("gives the places that hold another Event's own role this Event's role of that name", async () => {
    const slots = [{ ...SLOTS[1]!, tournament_slot_allowed_skills: [role('referee'), VIDEO] }];
    const has = [{ id: 'custom-e1-1', name: 'video JUDGE' }];
    const reads = { tournament_slot_config: slots, referee_skills: has };
    const known = database(LONGSWORD, [], reads);
    await create(known);
    expect(inserted(known.calls, 'referee_skills')).toBeUndefined();
    expect(rolesWritten(known.calls)).toEqual(['referee', 'custom-e1-1']);
    const asked = known.calls.find((c) => c.table === 'referee_skills')!;
    expect(asked.filters).toEqual([['eq', 'event_id', 'e1']]);

    const none = database(LONGSWORD, [], { ...reads, referee_skills: [] });
    await create(none);
    const [made, ...others] = inserted(none.calls, 'referee_skills') as Array<{ id: string }>;
    expect(others).toEqual([]);
    expect(made).toMatchObject({
      ...{ event_id: 'e1', name: 'Video judge', color: 'teal', is_system: false, description: '' },
    });
    expect(made!.id).toMatch(/^custom-e1-[0-9a-f]{6}$/);
    expect(rolesWritten(none.calls)).toEqual(['referee', made!.id]);
  });

  it('makes the missing roles in the order of the source: the first one names a place', async () => {
    const held = [
      role('custom-2025-side', 'Side judge', false, 5),
      role('custom-2025-main', 'Main judge', false, 4),
    ];
    const slots = [{ ...SLOTS[1]!, tournament_slot_allowed_skills: held }];
    const { calls, ...db } = database(LONGSWORD, [], {
      ...{ tournament_slot_config: slots, referee_skills: [] },
    });
    await create(db);
    const made = inserted(calls, 'referee_skills') as Array<{ name: string; sort_order: number }>;
    expect(made.map(({ name, sort_order }) => [name, sort_order])).toEqual([
      ['Side judge', 5],
      ['Main judge', 4],
    ]);
  });

  it('writes a role once for a place, when two roles of the source have the same name here', async () => {
    const twice = [VIDEO, role('custom-2025-video2', ' video judge', false)];
    const slots = [{ ...SLOTS[1]!, tournament_slot_allowed_skills: twice }];
    const { calls, ...db } = database(LONGSWORD, [], {
      ...{ tournament_slot_config: slots },
      ...{ referee_skills: [{ id: 'custom-e1-1', name: 'Video judge' }] },
    });
    await create(db);
    expect(rolesWritten(calls)).toEqual(['custom-e1-1']);
  });

  it("shows again this Event's hidden role that a place now needs", async () => {
    const slots = [{ ...SLOTS[1]!, tournament_slot_allowed_skills: [role('referee'), VIDEO] }];
    const { calls, ...db } = database(LONGSWORD, [], {
      ...{ tournament_slot_config: slots },
      ...{ referee_skills: [{ id: 'custom-e1-1', name: 'Video judge' }] },
    });
    await create(db);
    const shown = calls.find((c) => c.table === 'event_hidden_skills')!;
    expect([shown.verb, shown.filters]).toEqual([
      'delete',
      [
        ['eq', 'event_id', 'e1'],
        ['in', 'skill_id', ['custom-e1-1']],
      ],
    ]);
  });

  it('takes back the roles it made when the places cannot be written', async () => {
    const slots = [{ ...SLOTS[1]!, tournament_slot_allowed_skills: [VIDEO] }];
    const { calls, ...db } = database(LONGSWORD, ['insert tournament_slot_allowed_skills'], {
      ...{ tournament_slot_config: slots, referee_skills: [] },
    });
    await expect(create(db)).rejects.toThrow();
    const [made] = inserted(calls, 'referee_skills') as Array<{ id: string }>;
    const removed = calls.find((c) => c.table === 'referee_skills' && c.verb === 'delete');
    expect(removed?.filters).toEqual([['in', 'id', [made!.id]]]);
  });

  it("writes the places of the source's Event when the source has none and is of another Event", async () => {
    const shared = [
      {
        ...{ phase_type: 'pool', slot_index: 0, display_name: 'Four' },
        event_slot_config_default_skills: [role('head')],
      },
    ];
    const { calls, ...db } = database(LONGSWORD, [], {
      ...{ tournament_slot_config: [], event_slot_config_default: shared },
    });
    await create(db);
    const read = calls.find((c) => c.table === 'event_slot_config_default')!;
    expect(read.what).toBe(
      'phase_type, slot_index, display_name, event_slot_config_default_skills(referee_skills(id, name, color, description, is_system, sort_order))',
    );
    expect(read.filters).toEqual([['eq', 'event_id', 'e-old']]);
    expect(inserted(calls, 'tournament_slot_config')).toEqual([
      { tournament_id: 't-new', phase_type: 'pool', slot_index: 0, display_name: 'Four' },
    ]);
    expect(rolesWritten(calls)).toEqual(['head']);
  });

  it('writes the three usual places when that Event stores none either, and nothing inside one Event', async () => {
    const empty = { tournament_slot_config: [], event_slot_config_default: [] };
    const other = database(LONGSWORD, [], empty);
    await create(other);
    const rows = inserted(other.calls, 'tournament_slot_config') as Array<{ phase_type: string }>;
    expect(rows.filter((row) => row.phase_type === 'pool')).toHaveLength(3);
    expect(new Set(rolesWritten(other.calls))).toEqual(
      new Set(['arbitre_declarant', 'arbitre_assesseur', 'arbitre_table']),
    );

    const same = database({ ...LONGSWORD, event_id: 'e1' }, [], empty);
    await create(same);
    expect(inserted(same.calls, 'tournament_slot_config')).toBeUndefined();
  });

  it('changes the kind as a save of the source would: teams have no waitlist and no Swiss', async () => {
    const swiss = { ...LONGSWORD, format_json: { start: 'swiss' } };
    const { calls, ...db } = database(swiss);
    await create(db, { entrantKind: 'team', teamDefaultSize: 3 });
    expect(inserted(calls)).toMatchObject({
      ...{ entrant_kind: 'team', team_default_size: 3, max_waitlist: null, format_json: null },
    });
  });

  it('takes what the first step sends over the source, a cleared cap included', async () => {
    const { calls, ...db } = database(LONGSWORD);
    await create(db, { maxParticipants: null, maxWaitlist: 4, color: 'blue', wizardStep: 1 });
    expect(inserted(calls)).toMatchObject({
      ...{ max_participants: null, max_waitlist: 4, color: 'blue', wizard_step: 1 },
    });
  });

  it('drops the Armoury with another weapon, and keeps it with the same', async () => {
    const armoury = [{ weapon: 'Longsword', count: 4 }];
    const source = { ...LONGSWORD, entrant_kind: 'team', max_waitlist: null, armoury };
    const other = database(source);
    await create(other);
    expect(inserted(other.calls)).toMatchObject({ entrant_kind: 'team', armoury: null });
    const same = database({ ...source, weapon: null });
    await create(same);
    expect(inserted(same.calls)).toMatchObject({ armoury });
  });

  it('is judged as a save of the source: an individual one has no team size', async () => {
    const { calls, ...db } = database(LONGSWORD);
    await expect(create(db, { teamDefaultSize: 3 })).rejects.toThrow('has no team size');
    expect(inserted(calls)).toBeUndefined();
  });

  it("is refused from another club's Tournament, as from none", async () => {
    const { calls, ...db } = database(null);
    await expect(create(db)).rejects.toMatchObject({ response: { code: 'start_from_not_found' } });
    const read = calls.find((c) => String(c.what).startsWith('*, events!inner'))!;
    expect(read.what).toBe('*, events!inner(organization_id)');
    expect(read.filters).toEqual([
      ['eq', 'id', SOURCE_ID],
      ['eq', 'events.organization_id', 'org-1'],
    ]);
    expect(inserted(calls)).toBeUndefined();
  });

  it('takes no ruleset, card rules or format beside it', async () => {
    const { calls, ...db } = database(LONGSWORD);
    await expect(create(db, { rulesetCode: 'TF_v1' })).rejects.toThrow('rulesetCode');
    expect(inserted(calls)).toBeUndefined();
  });

  it('leaves no half-made draft when the referee places cannot be written', async () => {
    const { calls, ...db } = database(LONGSWORD, ['insert tournament_slot_allowed_skills']);
    await expect(create(db)).rejects.toThrow();
    const removed = calls.find((c) => c.table === 'tournaments' && c.verb === 'delete');
    expect(removed?.filters).toEqual([['eq', 'id', 't-new']]);
  });
});

describe('the Tournaments a new one may start from', () => {
  it("are the club's: this Event's first, then its other Events, newest first", async () => {
    const { calls, ...db } = database(null);
    const list = await service(db).listTournamentSources('e1', 'u1');
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'u1', 'admin');
    expect(list.map(({ eventName, name }) => `${eventName}: ${name}`)).toEqual([
      ...['Open 2026: Longsword', 'Open 2026: Sabre', 'Open 2027: Longsword', 'Open 2025: Rapier'],
    ]);
    expect(calls.find((c) => c.what === 'id, name, start_date')?.filters).toContainEqual([
      ...['eq', 'organization_id', 'org-1'],
    ]);
  });
});
