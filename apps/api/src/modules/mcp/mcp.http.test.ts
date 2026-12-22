/**
 * The MCP door through the real HTTP stack (`mcp.http.test-helper.ts`): the global filter, the
 * prefix, the real AuthGuard and real signed logins. What it proves: Claude's three first calls
 * answer, the 401 challenge survives the exception filter, a GET is a 405, and the real read-only
 * interceptor lets the door's reads answer (ruling 985). The tools that write, and their own
 * maintenance refusal, are `mcp.http.writes.test.ts`'s.
 */
import { NotFoundException } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { describe, expect, it, vi } from 'vitest';
import { MCP_INTERNAL_ERROR } from './mcp.controller';
import {
  connector,
  door,
  getMyDashboard,
  getUpcoming,
  listMyEvents,
  listOrganisedEvents,
  rpc,
  useMcpDoor,
  type ToolResultBody,
} from './mcp.http.test-helper';

useMcpDoor();

describe('the MCP door, over HTTP', () => {
  it('answers initialize as myclash', async () => {
    const res = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '0' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: { serverInfo: { name: string; version: string } };
    };
    expect(body.result.serverInfo.name).toBe('myclash');
    expect(body.result.serverInfo.version).toBe('1.18.0');
  });

  it('lists every tool, sorted', async () => {
    const res = await rpc('tools/list');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { tools: { name: string }[] } };
    expect(body.result.tools.map((t) => t.name).sort()).toEqual([
      'apply_draft',
      'apply_referee_assignment',
      'check_format',
      'compare_clubs',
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
      'draft_team_back',
      'draft_team_delete',
      'draft_team_draw',
      'draft_team_out',
      'draft_team_ratings_refresh',
      'draft_teams',
      'draft_tournament',
      'draft_tournament_delete',
      'draft_tournament_settings',
      'draft_tournament_status',
      'draft_unregistrations',
      'draft_venue_link',
      'estimate_pool_completion',
      'event_info',
      'event_people',
      'event_referees',
      'event_schedule',
      'find_fighters',
      'find_lagging_pools',
      'find_matches',
      'get_bracket_status',
      'get_fighter_stats',
      'get_judge_stats',
      'get_ring_status',
      'get_schedule_status',
      'get_tournament_summary',
      'list_rulesets',
      'my_events',
      'my_fight_history',
      'my_schedule',
      'my_stats',
      'my_upcoming',
      'my_workshops',
      'myclash_formats',
      'preview_referee_assignment',
      'rank_fighters',
      'reject_draft',
      'tournament_standings',
      'tournament_teams',
      'whoami',
    ]);
  });

  // Ruling 1110: a Match of her team is said as hers, "your team", by the three tools that list one.
  it('tells the model to say "your team" in my_events, my_schedule and my_upcoming alike', async () => {
    const res = await rpc('tools/list');
    const body = (await res.json()) as {
      result: { tools: { name: string; description: string }[] };
    };
    const described = (name: string) => body.result.tools.find((t) => t.name === name)?.description;
    expect(described('my_events')).toContain('say "your team"');
    expect(described('my_schedule')).toContain('say "your team"');
    expect(described('my_upcoming')).toContain('say "your team"');
  });

  // S6: what the person must hear before and after the yes to a list of people.
  it('tells the model what to say of a list of people', async () => {
    const res = await rpc('tools/list');
    const body = (await res.json()) as {
      result: { tools: { name: string; description: string }[] };
    };
    const described = (name: string) => body.result.tools.find((t) => t.name === name)?.description;
    expect(described('draft_people')).toContain(
      'for somebody new to MyClash on their Fighter profile',
    );
    expect(described('draft_people')).toContain('Ask about each of them before you take a yes');
    expect(described('draft_people')).toContain('(`knownClubs`)');
    expect(described('apply_draft')).toContain('(`withoutProfile`: they are on the Event');
    expect(described('apply_draft')).toContain('who found no place left (`noPlace`)');
    // K4: the swap refuses a role no place takes, and the model says why.
    expect(described('preview_referee_assignment')).toContain(
      "A role that no place of the Match's Pool or round takes under the Tournament's Staffing settings is refused",
    );
    expect(described('apply_draft')).toContain(
      'For people taken out, `notSaved` means not taken out by this draft, and a bout of theirs may be deleted already: check it in MyClash.',
    );
    for (const words of [
      'nobody is put on the waiting list',
      'is in no Pool until somebody puts them',
      'a Pool takes somebody only until its first bout is fought',
      'they are in no bout of it',
      'shares their name with another person of the Event: say the club',
    ]) {
      expect(described('draft_registrations')).toContain(words);
    }
    expect(described('apply_draft')).toContain('(null: no club) shares their name');
    for (const words of [
      'Their bouts not yet fought are deleted',
      'Deleting the last bout not yet fought can end the Tournament',
      'Nobody moves up from the waiting list',
      'stay on the Event',
    ]) {
      expect(described('draft_unregistrations')).toContain(words);
    }
  });

  it('refuses a limit past the cap before the tool runs', async () => {
    const res = await rpc('tools/call', { name: 'my_upcoming', arguments: { limit: 51 } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result?: { isError?: boolean; content: [{ text: string }] };
      error?: unknown;
    };
    // The SDK answers a bad argument as a tool error result (or a JSON-RPC error): never a run.
    expect(body.result?.isError === true || body.error !== undefined).toBe(true);
    expect(getUpcoming).not.toHaveBeenCalled();
  });

  it('refuses a fight-history limit past ten before the tool runs', async () => {
    const res = await rpc('tools/call', { name: 'my_fight_history', arguments: { limit: 11 } });
    const body = (await res.json()) as { result?: { isError?: boolean }; error?: unknown };
    expect(body.result?.isError === true || body.error !== undefined).toBe(true);
    expect(getMyDashboard).not.toHaveBeenCalled();
  });

  // S2: a format that breaks a rule passes the SDK's input check and gets its sentence; the SDK's
  // check is the shape's alone, so it refuses only a wrong type.
  it('answers check_format with the broken rule in words, and the SDK refuses a wrong type', async () => {
    const format = {
      start: 'pools',
      poolRounds: 2,
      cuts: [],
      ranking: 'last-round',
      ending: 'single_elim',
      poolSize: 8,
      bracketSize: 16,
    };
    const res = await rpc('tools/call', { name: 'check_format', arguments: { format } });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBeUndefined();
    expect(JSON.parse(body.result.content[0].text)).toEqual({
      runs: false,
      card: 'two-rounds-single',
      issues: ['A Tournament of 2 pool rounds has 1 cuts.'],
    });
    // "Only the top 1 goes on": a count out of bounds is the tool's answer, not the SDK's refusal.
    const one = await rpc('tools/call', {
      name: 'check_format',
      arguments: { format: { ...format, cuts: [{ goOn: 1, by: 'overall' }] } },
    });
    expect(JSON.parse(((await one.json()) as ToolResultBody).result.content[0].text)).toEqual({
      runs: false,
      card: 'two-rounds-single',
      issues: ['The number who go on after a round is at least 2.'],
    });
    const wrong = await rpc('tools/call', {
      name: 'check_format',
      arguments: { format: { ...format, poolRounds: 4 } },
    });
    const refused = (await wrong.json()) as { result?: { isError?: boolean }; error?: unknown };
    expect(refused.result?.isError === true || refused.error !== undefined).toBe(true);
  });

  it('answers a refusal as an error result with its one sentence, not a success', async () => {
    getMyDashboard.mockRejectedValue(new NotFoundException('no profile'));
    const res = await rpc('tools/call', { name: 'my_stats', arguments: {} });
    const body = (await res.json()) as {
      result: { isError?: boolean; content: [{ text: string }] };
    };
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toBe('You have no fighter profile yet.');
  });

  it('calls whoami for the signed-in account', async () => {
    const res = await rpc('tools/call', { name: 'whoami', arguments: {} });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { content: [{ type: string; text: string }] } };
    expect(listMyEvents).toHaveBeenCalledWith({ userId: 'user-1', staff: null });
    expect(listOrganisedEvents).toHaveBeenCalledWith('user-1');
    expect(JSON.parse(body.result.content[0].text)).toEqual({
      email: 'a@b.c',
      events: [{ name: 'FAL 2026', slug: 'fal-2026', startDate: '2026-03-14', roles: ['fighter'] }],
    });
  });

  // Ruling 985: a referee asks "when is my next bout?" while MyClash is in maintenance. Every MCP
  // call is a POST, so the read-only switch refused the question with the writes.
  it('answers a read tool while MyClash is read-only', async () => {
    door.readOnly = true;
    const res = await rpc('tools/call', { name: 'whoami', arguments: {} });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { isError?: boolean } };
    expect(body.result.isError).toBeUndefined();
    expect(listMyEvents).toHaveBeenCalledWith({ userId: 'user-1', staff: null });
  });

  it('answers a failed tool with a plain error, never its cause', async () => {
    listMyEvents.mockRejectedValue(new Error('relation "secret_table" does not exist'));
    const res = await rpc('tools/call', { name: 'whoami', arguments: {} });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: { isError: boolean; content: [{ text: string }] };
    };
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toBe('MyClash could not answer this. Try again later.');
  });

  it('answers 500 with a JSON-RPC error when the transport fails, and ends the reply', async () => {
    const spy = vi
      .spyOn(StreamableHTTPServerTransport.prototype, 'handleRequest')
      .mockRejectedValueOnce(new Error('transport broke'));
    try {
      const res = await rpc('tools/list', {});
      expect(res.status).toBe(500);
      expect(res.headers.get('content-type')).toBe('application/json');
      expect(await res.text()).toBe(MCP_INTERNAL_ERROR);
    } finally {
      spy.mockRestore();
    }
  });

  it('ends the reply when the transport fails after it began to answer', async () => {
    const spy = vi
      .spyOn(StreamableHTTPServerTransport.prototype, 'handleRequest')
      .mockImplementationOnce(async (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('{"jsonrpc":');
        throw new Error('transport broke mid-answer');
      });
    try {
      const res = await rpc('tools/list', {});
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('{"jsonrpc":');
    } finally {
      spy.mockRestore();
    }
  });

  it('answers a call with no login 401, with the challenge past the exception filter', async () => {
    const res = await rpc('tools/list', {}, null);
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="https://api.myclash.fr/.well-known/oauth-protected-resource/api/v1/mcp", scope="email profile offline_access"',
    );
    expect(listMyEvents).not.toHaveBeenCalled();
  });

  it('answers a GET 405, naming POST', async () => {
    const res = await fetch(door.url, {
      headers: { accept: 'text/event-stream', authorization: `Bearer ${connector}` },
    });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('POST');
  });
});
