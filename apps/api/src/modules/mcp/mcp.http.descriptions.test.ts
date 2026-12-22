/**
 * The descriptions Claude reads, through the real HTTP stack: a client may cut each at 2048 characters
 * and say nothing, and the end of a draft tool's is "never apply without their answer".
 */
import { describe, expect, it } from 'vitest';
import { rpc, useMcpDoor } from './mcp.http.test-helper';

useMcpDoor();

const CUT_AT = 2048;

async function descriptions(): Promise<[string, string][]> {
  const res = await rpc('tools/list');
  const body = (await res.json()) as {
    result: { tools: { name: string; description: string }[] };
  };
  return body.result.tools.map(({ name, description }) => [name, description]);
}

/** The draft tools of the teams (slice S9): a client that cuts a text keeps its start. */
const ASKS_FIRST = [
  'draft_teams',
  'draft_team_delete',
  'draft_team_draw',
  'draft_team_out',
  'draft_team_back',
  'draft_team_ratings_refresh',
];

describe('the descriptions of the MCP tools', () => {
  it.each(ASKS_FIRST)(
    '%s says in its first two sentences to ask, and what a yes calls',
    async (tool) => {
      const [, text] = (await descriptions()).find(([name]) => name === tool)!;
      const start = text.split('. ').slice(0, 2).join('. ');
      for (const words of ['then ask', 'on yes call apply_draft', 'never without their answer']) {
        expect(start).toContain(words);
      }
    },
  );

  it('are each under the length a client may cut them at', async () => {
    const all = await descriptions();
    expect(all.length).toBeGreaterThan(50);
    const long = all.filter(([, text]) => text.length >= CUT_AT);
    expect(long.map(([name, text]) => `${name}: ${text.length}`)).toEqual([]);
  });
});
