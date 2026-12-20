/**
 * Claude's drafts of a later pool round, through the real HTTP stack (slice S7): the arguments Claude
 * sees, and what the SDK refuses before the tool runs. That each refuses in maintenance, and what it is
 * annotated as, is `mcp.http.writes.test.ts`'s.
 */
import { describe, expect, it } from 'vitest';
import { from, rpc, useMcpDoor, type ToolResultBody } from './mcp.http.test-helper';

useMcpDoor();

const ONE_SIZE = 'A number of Pools or a Pool size, not both';

describe('the pool round drafts over HTTP', () => {
  it.each([
    ['draft_pool_round_prepare', 'round 1', { round: 1 }, 'round'],
    ['draft_pool_round_prepare', 'no round', {}, 'round'],
    ['draft_pool_round_prepare', 'both sizes', { round: 2, poolCount: 4, targetSize: 6 }, ONE_SIZE],
    [
      'draft_pool_round_prepare',
      'both Lower sizes',
      { round: 2, lower: { poolCount: 4, targetSize: 6 } },
      ONE_SIZE,
    ],
    ['draft_pool_round_prepare', 'a Pool size of 2', { round: 2, targetSize: 2 }, 'targetSize'],
    ['draft_pool_round_draw', 'both sizes', { round: 2, poolCount: 4, targetSize: 6 }, ONE_SIZE],
    ['draft_pool_round_draw', 'a way that is none', { round: 2, how: 'by-name' }, 'how'],
    ['draft_pool_round_draw', 'nobody who goes on', { round: 2, goesOn: [] }, 'goesOn'],
    [
      'draft_pool_round_draw',
      '501 names',
      { round: 2, goesOnLower: Array(501).fill({ name: 'Léa Roux' }) },
      'goesOnLower',
    ],
  ])('refuses %s of %s, before the tool runs', async (name, _, args, words) => {
    const res = await rpc('tools/call', {
      name,
      arguments: { event: 'fal-2026', tournament: 'longsword-open', ...args },
    });
    const body = (await res.json()) as ToolResultBody;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain(words);
    expect(from).not.toHaveBeenCalled();
  });

  // Each hands the SDK a whole refined object: should the SDK fall back to an empty schema, Claude
  // would see a tool that takes no arguments.
  it('lists their arguments, and says what to tell the person', async () => {
    const res = await rpc('tools/list');
    const body = (await res.json()) as {
      result: {
        tools: {
          name: string;
          description: string;
          inputSchema: { properties?: object; required?: string[] };
        }[];
      };
    };
    const tool = (name: string) => body.result.tools.find((t) => t.name === name)!;
    // Since S7 a tool prepares and draws the later rounds: no description says that none does.
    expect(body.result.tools.filter((t) => /no tool/i.test(t.description))).toEqual([]);
    expect(tool('draft_pools').description).toContain(
      'with draft_pool_round_prepare and draft_pool_round_draw',
    );
    expect(tool('draft_bracket').description).toContain('what fills the bracket');
    expect(tool('draft_match_schedule').description).toContain(
      'A bout of a pool round prepared and not drawn yet, with nobody in it, is placed too',
    );
    const prepare = tool('draft_pool_round_prepare');
    expect(Object.keys(prepare.inputSchema.properties ?? {}).sort()).toEqual([
      'event',
      'lower',
      'poolCount',
      'round',
      'targetSize',
      'tournament',
    ]);
    expect([...(prepare.inputSchema.required ?? [])].sort()).toEqual([
      'event',
      'round',
      'tournament',
    ]);
    for (const words of [
      'nobody is in them until the draw',
      'the name and level they have today: a Pool that stays may take that name',
      '`placedBoutsGone`',
      'the referee duties that go with those Pools and bouts (`dutiesGone`)',
      'A Pool with no `name` has one MyClash cannot show here',
      "find_matches with a Pool's name in `pool`",
      '50 unless you set its `limit`, up to 200',
      '50 at most in one draft',
      'one for another Tournament does not',
    ]) {
      expect(prepare.description).toContain(words);
    }
    const draw = tool('draft_pool_round_draw');
    expect(Object.keys(draw.inputSchema.properties ?? {}).sort()).toEqual([
      'again',
      'event',
      'goesOn',
      'goesOnLower',
      'how',
      'keepClubsApart',
      'keepMetApart',
      'lower',
      'poolCount',
      'round',
      'targetSize',
      'tournament',
    ]);
    expect([...(draw.inputSchema.required ?? [])].sort()).toEqual(['event', 'round', 'tournament']);
    for (const words of [
      'ask the person who goes on, never choose',
      'one alone there has no Pool and no bout',
      'a Pool that stays may take that name',
      'seats changed by hand since the last draw are lost',
      'the referee duties that go with those Pools and bouts (`dutiesGone`)',
      'two entries alike, or a Pool with no `name`: MyClash cannot show them or tell them apart',
      'each Fighter of the round before who is still in',
      'no Fighter does (no member of a team), the Tournament is not public',
      '`note` on the referees',
      'Who sits in which Pool is drawn at the yes',
      'tell the person to look at the referees in MyClash',
      'one for another Tournament does not',
    ]) {
      expect(draw.description).toContain(words);
    }
  });
});
