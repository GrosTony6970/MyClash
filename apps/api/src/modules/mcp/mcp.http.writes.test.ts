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
import { DRAFT_CALLS, lyonOpen, placements, WRITING_TOOLS } from './writing-tools.fixtures';

useMcpDoor();

const MAINTENANCE = 'MyClash is in maintenance: nothing can change right now.';

describe('the MCP tools that write, over HTTP', () => {
  // A new write tool must be named here, and proved below to refuse in maintenance, before it
  // ships.
  it('marks every tool read-only but the named writing tools', async () => {
    const res = await rpc('tools/list');
    const body = (await res.json()) as {
      result: { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] };
    };
    const notReadOnly = body.result.tools.filter((t) => t.annotations?.readOnlyHint !== true);
    expect(notReadOnly.map((t) => t.name).sort()).toEqual(WRITING_TOOLS);
    const drafts = WRITING_TOOLS.filter((name) => name.startsWith('draft_'));
    expect(DRAFT_CALLS.map(([name]) => name).sort()).toEqual(drafts);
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
    // A draft tool writes a draft and nothing in the Event; `draft_event` writes nothing at all. None is
    // a read, so read-only mode hides them with the apply they lead to.
    for (const [name] of DRAFT_CALLS) {
      expect(annotations(name), name).toEqual({ ...writes, destructiveHint: false });
    }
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

  it.each(DRAFT_CALLS)(
    'refuses %s while MyClash is read-only, before any other read',
    async (name, args) => {
      door.readOnly = true;
      const res = await rpc('tools/call', { name, arguments: args });
      const body = (await res.json()) as ToolResultBody;
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toBe(MAINTENANCE);
      expect(from.mock.calls.map(([table]) => table)).toEqual(['feature_flags']);
      expect(createDraftFromAction).not.toHaveBeenCalled();
      expect(createEvent).not.toHaveBeenCalled();
    },
  );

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
