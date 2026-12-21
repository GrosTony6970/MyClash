/**
 * The tools that write, through the real HTTP stack (`mcp.http.test-helper.ts`). The door passes
 * read-only mode whole (ruling 985), so each tool that writes asks the switch itself: what this
 * file proves is that each one refuses in maintenance having read the switch and nothing else,
 * and that the SDK refuses a bad argument before the tool runs.
 */
import { describe, expect, it } from 'vitest';
import {
  applyDraft,
  createDraftFromAction,
  createEvent,
  door,
  from,
  rpc,
  setRefereeRoleAssignment,
  updateDraft,
  useMcpDoor,
  type ToolResultBody,
} from './mcp.http.test-helper';

useMcpDoor();

const MAINTENANCE = 'MyClash is in maintenance: nothing can change right now.';

const placements = [{ match: 'LSW-P2-M04', piste: 'Piste 2', start: '2026-12-05 14:30' }];

const lyonOpen = { name: 'Lyon Open', startDate: '2027-02-13', endDate: '2027-02-14' };

describe('the MCP tools that write, over HTTP', () => {
  // A new write tool must be named here, and proved below to refuse in maintenance, before it
  // ships.
  it('marks every tool read-only but the named writing tools', async () => {
    const res = await rpc('tools/list');
    const body = (await res.json()) as {
      result: { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] };
    };
    const notReadOnly = body.result.tools.filter((t) => t.annotations?.readOnlyHint !== true);
    expect(notReadOnly.map((t) => t.name).sort()).toEqual([
      'apply_draft',
      'apply_referee_assignment',
      'draft_auto_assign_referees',
      'draft_bracket',
      'draft_event',
      'draft_event_settings',
      'draft_event_status',
      'draft_match_schedule',
      'draft_people',
      'draft_piste_delete',
      'draft_piste_rename',
      'draft_pistes',
      'draft_pool_crew',
      'draft_pool_round_draw',
      'draft_pool_round_prepare',
      'draft_pools',
      'draft_referee_lock',
      'draft_referee_roster',
      'draft_referee_unlock',
      'draft_registrations',
      'draft_tournament',
      'draft_tournament_delete',
      'draft_tournament_settings',
      'draft_tournament_status',
      'draft_unregistrations',
      'draft_venue_link',
      'reject_draft',
    ]);
  });

  // Ruling 1045: the yes changes the Event, so claude.ai asks the person to allow it too; the no
  // only marks the draft.
  it("annotates the chat's apply as destructive and its reject as not", async () => {
    const res = await rpc('tools/list');
    const body = (await res.json()) as {
      result: { tools: { name: string; annotations?: Record<string, boolean> }[] };
    };
    const annotations = (name: string) =>
      body.result.tools.find((t) => t.name === name)?.annotations;
    const writes = { readOnlyHint: false, idempotentHint: false, openWorldHint: false };
    expect(annotations('apply_draft')).toEqual({ ...writes, destructiveHint: true });
    expect(annotations('reject_draft')).toEqual({ ...writes, destructiveHint: false });
    // It writes nothing: the create is apply_draft's. It is no read, so read-only mode hides it
    // with the apply it leads to.
    expect(annotations('draft_event')).toEqual({ ...writes, destructiveHint: false });
    // A draft of the Event's settings: a draft row, nothing in the Event until apply_draft.
    expect(annotations('draft_event_settings')).toEqual({ ...writes, destructiveHint: false });
    expect(annotations('draft_event_status')).toEqual({ ...writes, destructiveHint: false });
    // S4: a draft of the Event's pistes, nothing in the Event until apply_draft.
    expect(annotations('draft_pistes')).toEqual({ ...writes, destructiveHint: false });
    expect(annotations('draft_piste_rename')).toEqual({ ...writes, destructiveHint: false });
    expect(annotations('draft_piste_delete')).toEqual({ ...writes, destructiveHint: false });
    expect(annotations('draft_venue_link')).toEqual({ ...writes, destructiveHint: false });
    // S6: a draft of people for the Event's roster, nobody on it until apply_draft.
    expect(annotations('draft_people')).toEqual({ ...writes, destructiveHint: false });
    expect(annotations('draft_registrations')).toEqual({ ...writes, destructiveHint: false });
    expect(annotations('draft_unregistrations')).toEqual({ ...writes, destructiveHint: false });
    // S7: a draft of a later pool round, no Pool until apply_draft.
    expect(annotations('draft_pool_round_prepare')).toEqual({ ...writes, destructiveHint: false });
    expect(annotations('draft_pool_round_draw')).toEqual({ ...writes, destructiveHint: false });
    // S8: a draft of the referees, nobody on the list or on a Pool until apply_draft.
    expect(annotations('draft_referee_roster')).toEqual({ ...writes, destructiveHint: false });
    expect(annotations('draft_pool_crew')).toEqual({ ...writes, destructiveHint: false });
    for (const name of [
      'draft_auto_assign_referees',
      'draft_referee_lock',
      'draft_referee_unlock',
    ]) {
      expect(annotations(name)).toEqual({ ...writes, destructiveHint: false });
    }
    // S5: a draft of a Tournament's status, nothing in the Event until apply_draft.
    expect(annotations('draft_tournament_status')).toEqual({ ...writes, destructiveHint: false });
    expect(annotations('draft_tournament_settings')).toEqual({ ...writes, destructiveHint: false });
    // S5c: a draft of a Tournament's delete: the delete is apply_draft's.
    expect(annotations('draft_tournament_delete')).toEqual({ ...writes, destructiveHint: false });
  });

  it.each(['apply_draft', 'reject_draft'])(
    'refuses %s while MyClash is read-only, before it reads anything else',
    async (name) => {
      door.readOnly = true;
      const res = await rpc('tools/call', { name, arguments: { confirmation: 'any' } });
      const body = (await res.json()) as ToolResultBody;
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toBe(MAINTENANCE);
      expect(from.mock.calls.map(([table]) => table)).toEqual(['feature_flags']);
      expect(applyDraft).not.toHaveBeenCalled();
      expect(updateDraft).not.toHaveBeenCalled();
    },
  );

  it('refuses apply_referee_assignment while MyClash is read-only, and writes nothing', async () => {
    door.readOnly = true;
    const res = await rpc('tools/call', {
      name: 'apply_referee_assignment',
      arguments: { confirmation: 'any-confirmation' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toBe(MAINTENANCE);
    expect(setRefereeRoleAssignment).not.toHaveBeenCalled();
  });

  it.each([
    ['draft_tournament', { event: 'fal-2026', name: 'Sabre Open', slug: 'sabre-open' }],
    ['draft_pools', { event: 'fal-2026', tournament: 'longsword-open', poolCount: 4 }],
    ['draft_bracket', { event: 'fal-2026', tournament: 'longsword-open', qualifyCount: 16 }],
    ['draft_pool_round_prepare', { event: 'fal-2026', tournament: 'longsword-open', round: 2 }],
    ['draft_pool_round_draw', { event: 'fal-2026', tournament: 'longsword-open', round: 2 }],
    ['draft_match_schedule', { event: 'fal-2026', tournament: 'longsword-open', placements }],
    ['draft_pistes', { event: 'fal-2026', pistes: [{ name: 'Piste 4' }] }],
    ['draft_piste_rename', { event: 'fal-2026', piste: 'Piste 2', name: 'Finals piste' }],
    ['draft_piste_delete', { event: 'fal-2026', piste: 'Piste 2' }],
    ['draft_venue_link', { event: 'fal-2026', venue: 'Gymnase Jean Moulin' }],
    ['draft_people', { event: 'fal-2026', people: [{ givenName: 'Léa', familyName: 'Martin' }] }],
    ['draft_referee_roster', { event: 'fal-2026', people: [{ name: 'Léa Martin' }] }],
    ['draft_auto_assign_referees', { event: 'fal-2026' }],
    ['draft_referee_lock', { event: 'fal-2026', sendAnyway: true }],
    ['draft_referee_unlock', { event: 'fal-2026' }],
    [
      'draft_pool_crew',
      {
        event: 'fal-2026',
        tournament: 'longsword-open',
        pool: 'Pool 2',
        places: [{ role: 'Table', referee: null }],
      },
    ],
    [
      'draft_registrations',
      { event: 'fal-2026', tournament: 'longsword-open', people: [{ name: 'Léa Martin' }] },
    ],
    [
      'draft_unregistrations',
      { event: 'fal-2026', tournament: 'longsword-open', people: [{ name: 'Léa Martin' }] },
    ],
    [
      'draft_tournament_status',
      { event: 'fal-2026', tournament: 'longsword-open', status: 'published' },
    ],
    [
      'draft_tournament_settings',
      { event: 'fal-2026', tournament: 'longsword-open', maxEntrants: 64 },
    ],
    ['draft_tournament_delete', { event: 'fal-2026', tournament: 'longsword-open' }],
    ['draft_event', lyonOpen],
    ['draft_event_settings', { event: 'fal-2026', startDate: '2027-02-20' }],
    ['draft_event_status', { event: 'fal-2026', status: 'published' }],
  ])('refuses %s while MyClash is read-only, before any other read', async (name, args) => {
    door.readOnly = true;
    const res = await rpc('tools/call', { name, arguments: args });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toBe(MAINTENANCE);
    expect(from.mock.calls.map(([table]) => table)).toEqual(['feature_flags']);
    expect(createDraftFromAction).not.toHaveBeenCalled();
    expect(createEvent).not.toHaveBeenCalled();
  });

  // The confirmation carries the city: its cap keeps the worst confirmation under 4096.
  it('refuses a draft_event city over 100 characters, before the tool runs', async () => {
    const res = await rpc('tools/call', {
      name: 'draft_event',
      arguments: { ...lyonOpen, city: 'a'.repeat(101) },
    });
    const body = (await res.json()) as { result: { isError?: boolean } };
    expect(body.result.isError).toBe(true);
    expect(from).not.toHaveBeenCalled();
  });

  // Given both, Generate Pools uses poolCount and ignores the size the draft would show. Neither is
  // the format's Pool size (ruling 1062.11, `draft-sizes.test.ts`).
  it.each([['both poolCount and targetSize', { poolCount: 4, targetSize: 6 }]])(
    'refuses draft_pools with %s, before the tool runs',
    async (_case, counts) => {
      const res = await rpc('tools/call', {
        name: 'draft_pools',
        arguments: { event: 'fal-2026', tournament: 'longsword-open', ...counts },
      });
      const body = (await res.json()) as ToolResultBody;
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toContain('Give poolCount or targetSize, not both.');
      expect(from).not.toHaveBeenCalled();
    },
  );

  it('refuses a draft_tournament name of spaces, before the tool runs', async () => {
    const res = await rpc('tools/call', {
      name: 'draft_tournament',
      arguments: { event: 'fal-2026', name: '    ', slug: 'sabre-open' },
    });
    const body = (await res.json()) as { result: { isError?: boolean } };
    expect(body.result.isError).toBe(true);
    expect(from).not.toHaveBeenCalled();
  });

  // S3: a format card by its id; Custom is no card a tool may name.
  it('refuses a draft_tournament format that is no card, Custom included, before the tool runs', async () => {
    for (const format of ['custom', 'round-robin']) {
      const res = await rpc('tools/call', {
        name: 'draft_tournament',
        arguments: { event: 'fal-2026', name: 'Sabre Open', slug: 'sabre-open', format },
      });
      const body = (await res.json()) as { result: { isError?: boolean } };
      expect(body.result.isError).toBe(true);
    }
    expect(from).not.toHaveBeenCalled();
  });

  it('refuses a draft_match_schedule of 51 placements, before the tool runs', async () => {
    const res = await rpc('tools/call', {
      name: 'draft_match_schedule',
      arguments: {
        event: 'fal-2026',
        tournament: 'longsword-open',
        placements: Array.from({ length: 51 }, () => placements[0]),
      },
    });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('At most 50 placements in one draft.');
    expect(from).not.toHaveBeenCalled();
  });

  it('refuses a draft_pistes of 51 pistes, before the tool runs', async () => {
    const res = await rpc('tools/call', {
      name: 'draft_pistes',
      arguments: {
        event: 'fal-2026',
        pistes: Array.from({ length: 51 }, (_, i) => ({ name: `Piste ${i}` })),
      },
    });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('At most 50 pistes in one draft.');
    expect(from).not.toHaveBeenCalled();
  });

  const people = (n: number) => Array(n).fill({ name: 'Léa Martin' }) as object[];
  it('refuses a draft_people of 301 people, before the tool runs', async () => {
    const res = await rpc('tools/call', {
      name: 'draft_people',
      arguments: {
        event: 'fal-2026',
        people: Array(301).fill({ givenName: 'Léa', familyName: 'Martin' }),
      },
    });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('At most 300 people in one draft.');
    expect(from).not.toHaveBeenCalled();
  });

  it.each([
    ['draft_registrations', '301 people', people(301), 'At most 300 people in one draft.'],
    ['draft_registrations', 'a seed under 1', [{ name: 'Léa Martin', seed: 0 }], 'seed'],
    ['draft_unregistrations', '21 people', people(21), 'At most 20 people in one draft.'],
  ])('refuses %s of %s, before the tool runs', async (name, _, people, words) => {
    const res = await rpc('tools/call', {
      name,
      arguments: { event: 'fal-2026', tournament: 'longsword-open', people },
    });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain(words);
    expect(from).not.toHaveBeenCalled();
  });

  // The SDK words a refusal of its own: it must not quote the address it refused.
  it('refuses a draft_people email over 500 characters without quoting it', async () => {
    const email = `${'x'.repeat(500)}@example.com`;
    const res = await rpc('tools/call', {
      name: 'draft_people',
      arguments: {
        event: 'fal-2026',
        people: [{ givenName: 'Léa', familyName: 'Martin', email }],
      },
    });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).not.toContain('@');
    expect(from).not.toHaveBeenCalled();
  });

  // `draft_pools` hands the SDK a whole refined object, not a shape: should the SDK fall back to
  // an empty schema, Claude would see a tool that takes no arguments.
  it("lists the draft tools' arguments", async () => {
    const res = await rpc('tools/list');
    const body = (await res.json()) as {
      result: {
        tools: {
          name: string;
          inputSchema: { properties?: Record<string, { type?: string }>; required?: string[] };
        }[];
      };
    };
    const schema = (name: string) => body.result.tools.find((t) => t.name === name)!.inputSchema;
    const pools = schema('draft_pools');
    expect(Object.keys(pools.properties ?? {}).sort()).toEqual([
      'event',
      'poolCount',
      'schoolSeparation',
      'skillBalance',
      'targetSize',
      'teamSpread',
      'tournament',
    ]);
    expect([...(pools.required ?? [])].sort()).toEqual(['event', 'tournament']);
    const tournament = schema('draft_tournament');
    expect(Object.keys(tournament.properties ?? {}).sort()).toEqual([
      'color',
      'event',
      'format',
      'maxEntrants',
      'maxWaitlist',
      'name',
      'ruleset',
      'rulesetVersion',
      'slug',
      'team',
      'weapon',
    ]);
    expect(tournament.properties?.['name']?.type).toBe('string');
    // A card or a whole format: the union reaches Claude whole (slice S5).
    expect(JSON.stringify(tournament.properties?.['format'])).toContain('poolRounds');
    const bracket = schema('draft_bracket');
    expect(Object.keys(bracket.properties ?? {}).sort()).toEqual([
      'bracketSize',
      'event',
      'phaseType',
      'qualifyCount',
      'tournament',
    ]);
    expect([...(bracket.required ?? [])].sort()).toEqual(['event', 'tournament']);
    const times = schema('draft_match_schedule');
    expect([...(times.required ?? [])].sort()).toEqual(['event', 'placements', 'tournament']);
    const items = (times.properties?.['placements'] as { items?: typeof times } | undefined)?.items;
    expect([...(items?.required ?? [])].sort()).toEqual(['match', 'piste', 'start']);
    const event = schema('draft_event');
    expect(Object.keys(event.properties ?? {}).sort()).toEqual([
      'city',
      'club',
      'country',
      'endDate',
      'kind',
      'name',
      'slug',
      'startDate',
      'timezone',
    ]);
    expect([...(event.required ?? [])].sort()).toEqual(['endDate', 'name', 'startDate']);
  });
});
