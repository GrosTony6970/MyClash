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

describe('draft_pool_crew over HTTP', () => {
  const TABLE = { role: 'Table', referee: PAUL };
  it.each<[string, object[], string]>([
    ['no place', [], 'places'],
    ['seven places', Array(7).fill(TABLE) as object[], 'At most 6 places in one draft.'],
    // Nobody is said, never understood: a place left out of the words would be cleared.
    ['a place that says no referee', [{ role: 'Table' }], 'referee'],
  ])('refuses %s, before the tool runs', async (_, places, words) => {
    const res = await rpc('tools/call', {
      name: 'draft_pool_crew',
      arguments: { event: 'fal-2026', tournament: 'longsword-open', pool: 'Pool 2', places },
    });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain(words);
    expect(from).not.toHaveBeenCalled();
  });

  it('lists its arguments, and says what to tell the person', async () => {
    const { inputSchema, description } = await tool('draft_pool_crew');
    const all = ['event', 'places', 'pool', 'tournament'];
    expect(Object.keys(inputSchema.properties ?? {}).sort()).toEqual(all);
    expect(inputSchema.required?.sort()).toEqual(all);
    for (const words of [
      'from how many bouts (`leaving`)',
      'who keeps the place on each (`keeps`; empty: nobody)',
      '`nobodyOn`',
      'their yes goes over exactly those',
      'true only until the second is written',
      'it blocks nothing',
      'One Pool at a time: draft the next one after their yes.',
      'one for another Tournament does not',
      'whose place was taken out of the Pools in Staffing: whoever was left in it is taken off',
    ]) {
      expect(description).toContain(words);
    }
  });
});

describe('draft_auto_assign_referees over HTTP', () => {
  it('takes the Event alone, and says what to tell the person', async () => {
    const { inputSchema, description } = await tool('draft_auto_assign_referees');
    expect(Object.keys(inputSchema.properties ?? {})).toEqual(['event']);
    expect(inputSchema.required).toEqual(['event']);
    for (const words of [
      'who takes it (`takes`;',
      'who goes (`leaves`)',
      'each `empty` place',
      '`unitsAsTheyAre`',
      '`keptByHand`',
      '`startedUnits`',
      'never cut it in silence',
      'a draft of more than 500 places, counting each place that changes or stays empty',
      'writes this plan whole, or nothing',
      'A new draft of the same kind replaces this one.',
    ]) {
      expect(description).toContain(words);
    }
  });
});

describe('draft_referee_lock and draft_referee_unlock over HTTP', () => {
  it('the lock takes the Event, and "send anyway" only as her answer', async () => {
    const { inputSchema, description } = await tool('draft_referee_lock');
    expect(Object.keys(inputSchema.properties ?? {}).sort()).toEqual(['event', 'sendAnyway']);
    expect(inputSchema.required).toEqual(['event']);
    for (const words of [
      'who gets the lock message (`told`)',
      'say that such a message can go to somebody not named',
      '`no_account`',
      '`not_public`',
      '`nothing_to_come`',
      '(`emptyPlaces`)',
      'never give it before you asked it and they said yes',
      'sends those and no other',
      'The lock message names no time',
      'beside the lock message when their assignment changed too',
    ]) {
      expect(description).toContain(words);
    }
  });

  it('the unlock takes the Event alone, and says that nobody is told', async () => {
    const { inputSchema, description } = await tool('draft_referee_unlock');
    expect(Object.keys(inputSchema.properties ?? {})).toEqual(['event']);
    expect(description).toContain('nobody gets a message');
    expect(description).toContain('rings until the next lock');
    // What that lock tells, exactly (controller rulings K3, K3b).
    expect(description).toContain('or that message is more than a day old');
    expect(description).toContain(
      'whether that one goes or not, with a message giving the new time',
    );
    expect(description).toContain('ten minutes after the lock or sooner when that start is near');
    // n2: who it can reach, and what the reminders do.
    expect(description).toContain('can go to somebody the lock message does not name');
    expect(description).toContain('one that rang for the same start does not ring again');
  });

  it('refuses a "send anyway" that is no yes or no, before the tool runs', async () => {
    const res = await rpc('tools/call', {
      name: 'draft_referee_lock',
      arguments: { event: 'fal-2026', sendAnyway: 'Paul' },
    });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(from).not.toHaveBeenCalled();
  });
});

describe('event_referees over HTTP', () => {
  it('takes the Event alone, and says that it gives no rating', async () => {
    const { inputSchema, description } = await tool('event_referees');
    expect(Object.keys(inputSchema.properties ?? {})).toEqual(['event']);
    expect(description).toContain('Ratings are never said');
  });
});
