/**
 * Claude's tools for the Event's referees, through the real HTTP stack (slice S8): the arguments Claude
 * sees, and what the SDK refuses before the tool runs. That each refuses in maintenance, and what it is
 * annotated as, is `mcp.http.writes.test.ts`'s.
 */
import { describe, expect, it } from 'vitest';
import { from, rpc, useMcpDoor, type ToolResultBody } from './mcp.http.test-helper';

useMcpDoor();

interface Listed {
  name: string;
  description: string;
  inputSchema: { properties?: object; required?: string[] };
}
async function tool(name: string): Promise<Listed> {
  const body = (await (await rpc('tools/list')).json()) as { result: { tools: Listed[] } };
  return body.result.tools.find((one) => one.name === name)!;
}

const PAUL = { name: 'Paul Petit' };
const days = (...given: object[]) => [{ ...PAUL, days: given }];

describe('draft_referee_roster over HTTP', () => {
  it.each<[string, object[], string]>([
    ['nobody', [], 'people'],
    ['61 people', Array(61).fill(PAUL) as object[], 'At most 60 people in one draft.'],
    ['a day that is no date', days({ date: 'Saturday' }), 'date'],
    ['an hour past midnight', days({ date: '2026-03-14', from: '24:30' }), 'An hour is HH:MM'],
    ['midnight as a start', days({ date: '2026-03-14', from: '24:00' }), 'An hour is HH:MM'],
    ['no role at all', [{ ...PAUL, roles: [] }], 'roles'],
  ])('refuses %s, before the tool runs', async (_, people, words) => {
    const res = await rpc('tools/call', {
      name: 'draft_referee_roster',
      arguments: { event: 'fal-2026', people },
    });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain(words);
    expect(from).not.toHaveBeenCalled();
  });

  it('lists its arguments, and says what to tell the person', async () => {
    const { inputSchema, description } = await tool('draft_referee_roster');
    expect(Object.keys(inputSchema.properties ?? {}).sort()).toEqual(['event', 'people']);
    expect(inputSchema.required?.sort()).toEqual(['event', 'people']);
    for (const words of [
      'their MyClash profile is then marked as a referee',
      '`rolesHeld`',
      '`dutiesOutside`',
      'never says or sets a rating',
      'more than three roles for one person',
      'A new draft of the same kind replaces this one.',
    ]) {
      expect(description).toContain(words);
    }
  });
});

describe('event_referees over HTTP', () => {
  it('takes the Event alone, and says that it gives no rating', async () => {
    const { inputSchema, description } = await tool('event_referees');
    expect(Object.keys(inputSchema.properties ?? {})).toEqual(['event']);
    expect(description).toContain('Ratings are never said');
  });
});
