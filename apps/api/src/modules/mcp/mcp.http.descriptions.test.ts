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

describe('the descriptions of the MCP tools', () => {
  it('are each under the length a client may cut them at', async () => {
    const all = await descriptions();
    expect(all.length).toBeGreaterThan(50);
    const long = all.filter(([, text]) => text.length >= CUT_AT);
    expect(long.map(([name, text]) => `${name}: ${text.length}`)).toEqual([]);
  });
});
