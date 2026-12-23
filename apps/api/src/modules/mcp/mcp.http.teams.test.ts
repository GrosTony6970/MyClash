/**
 * The tools of the teams (slice S9) through the real HTTP stack: what their schema refuses before the tool
 * runs, and what their descriptions say.
 */
import { TOURNAMENT_COLORS } from '@myclash/types/word-keys';
import { describe, expect, it } from 'vitest';
import { from, rpc, useMcpDoor, type ToolResultBody } from './mcp.http.test-helper';

useMcpDoor();

const NILS = { name: 'Nils Faure' };
const ask = async (name: string, asked: object) => {
  const args = { event: 'fal-2026', tournament: 'team-open', ...asked };
  const res = await rpc('tools/call', { name, arguments: args });
  return ((await res.json()) as ToolResultBody).result;
};
const call = (teams: object[]) => ask('draft_teams', { teams });
const tool = async (name: string) => {
  const body = (await (await rpc('tools/list')).json()) as {
    result: { tools: { name: string; description: string; inputSchema: object }[] };
  };
  return body.result.tools.find((one) => one.name === name)!;
};

describe('draft_teams over HTTP', () => {
  it.each<[string, object[], string]>([
    ['no team', [], 'teams'],
    [
      '33 teams',
      Array(33).fill({ name: 'Nice', seed: 1 }) as object[],
      'At most 32 teams in one draft.',
    ],
    [
      '201 people',
      Array(21).fill({ name: 'Nice', create: true, people: Array(10).fill(NILS) }) as object[],
      'At most 200 people in one draft of teams.',
    ],
    [
      '11 people for a team',
      [{ name: 'Nice', people: Array(11).fill(NILS) as object[] }],
      'people',
    ],
    ['a size of 11', [{ name: 'Nice', size: 11 }], 'size'],
    ['a seat 0', [{ name: 'Nice', seats: [{ seat: 0, person: NILS }] }], 'seat'],
    // Whoever has the seat is never put off it by a silence.
    ['a seat given to nobody', [{ name: 'Nice', seats: [{ seat: 1, person: null }] }], 'person'],
    ['a colour MyClash does not have', [{ name: 'Nice', color: 'mauve' }], 'color'],
    ['a rule MyClash does not have', [{ name: 'Nice', accept: ['anything'] }], 'accept'],
    ['a field it does not know', [{ name: 'Nice', logo: 'x' }], 'logo'],
    ['a name of spaces', [{ name: '   ' }], 'name'],
  ])('refuses %s, before the tool runs', async (_, teams, words) => {
    const result = await call(teams);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(words);
    expect(from).not.toHaveBeenCalled();
  });

  it('says to accept a rule only after a clear yes, and takes the colours of the pickers', async () => {
    const { description, inputSchema } = await tool('draft_teams');
    for (const words of [
      'every seat, the empty ones too',
      'name the rule and ask whether they accept the team as it is; only after a clear yes',
      'whoever you do not name stays',
      'Never guess where somebody goes',
      'both `remove` take off the team',
      'Take somebody off their other team in the same draft (`remove` there)',
      'the Pools or the bracket are drawn, and this new team is in none',
      'whoever comes or changes seat, and referees at the time of a Match of the team, loses that duty',
      'one for another Tournament does not',
    ]) {
      expect(description).toContain(words);
    }
    for (const color of TOURNAMENT_COLORS) {
      expect(JSON.stringify(inputSchema)).toContain(`"${color}"`);
    }
  });
});

describe('draft_team_draw over HTTP', () => {
  const RANDOM = { people: [NILS, NILS], order: 'random', language: 'en' };
  it.each<[string, object, string]>([
    ['one person', { people: [NILS] }, 'people'],
    [
      '201 people',
      { people: Array(201).fill(NILS) as object[] },
      'At most 200 people in one Team draw.',
    ],
    ['no order', { order: undefined }, 'order'],
    ['a language no draw has', { language: 'de' }, 'language'],
    // The size is the Tournament's: it is changed there first.
    ['a size', { size: 4 }, 'size'],
  ])('refuses %s, before the tool runs', async (_, over, words) => {
    const result = await ask('draft_team_draw', { ...RANDOM, ...over });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(words);
    expect(from).not.toHaveBeenCalled();
  });

  it('says to name who is drawn, never to guess the teams, and what to read out after the yes', async () => {
    const { description } = await tool('draft_team_draw');
    for (const words of [
      'by name who is drawn',
      'if they said "the others", read them back first',
      'if they ask for another, change it first',
      'nor who is with whom, before the yes: never guess it',
      'After the yes, read out `report.teams`',
      'tournament_teams has the teams',
    ]) {
      expect(description).toContain(words);
    }
  });
});

describe('draft_team_out and draft_team_back over HTTP', () => {
  it('take the two words of MyClash and no other', async () => {
    const result = await ask('draft_team_out', { team: 'Lyon A', status: 'injured' });
    expect(result.content[0].text).toContain('status');
    expect(from).not.toHaveBeenCalled();
  });

  it('say that the word is the person’s, and everything the yes does', async () => {
    const out = (await tool('draft_team_out')).description;
    const back = (await tool('draft_team_back')).description;
    for (const words of [
      'when they did not say it, leave it out and ask; never pick it',
      'forfeited at once',
      'they stay, for the person to forfeit on the bracket page',
    ]) {
      expect(out).toContain(words);
    }
    for (const words of [
      'forfeited again at once, because their other team is out too',
      'the forfeits whose Match stays as it is',
      'the team still has its seat in it (`withTeam`), or is not put in it (`withoutTeam`)',
      'it is refused when there is no place',
    ]) {
      expect(back).toContain(words);
    }
    for (const description of [out, back]) {
      for (const words of [
        'MyClash then fills the bracket',
        'after the last of these forfeits the Pools are over (`pools`), or that pool round is (`round`)',
        'is filled AGAIN, so a team can take a seat in it and another lose its own: say it',
        // One sentence, so that "stay as they are" is never said alone.
        'The duties of the referees stay as they are, except that whoever comes into a Match of a bracket so ' +
          'filled loses any duty they have at that time.',
        'One team per draft',
      ]) {
        expect(description).toContain(words);
      }
    }
  });
});

describe('draft_team_ratings_refresh over HTTP', () => {
  it('says what is replaced, what to read out after the yes, and that no rating is given', async () => {
    const { description } = await tool('draft_team_ratings_refresh');
    for (const words of [
      'is replaced by the one of today',
      'After the yes, say `report.ratings`',
      'The rating of a person is never given',
    ]) {
      expect(description).toContain(words);
    }
  });
});

describe('the older tools', () => {
  it.each([
    'draft_tournament',
    'draft_registrations',
    'draft_unregistrations',
    'draft_pools',
    'draft_bracket',
  ])('%s sends to draft_teams for the teams of a team Tournament', async (name) => {
    expect((await tool(name)).description).toContain('draft_teams');
  });

  // Each where a person would ask for the other next.
  it.each<[string, string[]]>([
    ['draft_tournament', ['draft_team_draw']],
    ['draft_unregistrations', ['draft_team_out']],
    ['draft_teams', ['draft_team_draw', 'draft_team_delete', 'draft_team_ratings_refresh']],
    ['draft_team_delete', ['draft_team_out', 'tournament_teams']],
    ['draft_team_draw', ['draft_team_ratings_refresh', 'tournament_teams']],
    [
      'tournament_teams',
      ['draft_teams', 'draft_team_draw', 'draft_team_out', 'draft_team_back', 'draft_team_delete'],
    ],
  ])('%s sends to %s', async (name, others) => {
    const { description } = await tool(name);
    for (const other of others) expect(description).toContain(other);
  });

  it('event_people sends to tournament_teams', async () => {
    expect((await tool('event_people')).description).toContain(
      'tournament_teams has the teams whole',
    );
  });
});

describe('tournament_teams over HTTP', () => {
  it('says when its list is cut, and that it gives no rating of a person', async () => {
    const { description } = await tool('tournament_teams');
    expect(description).toContain('when `total` is more than you read, say so or read on');
    expect(description).toContain('It never says a rating of a person');
    expect(description).toContain('after a yes whose answer was lost');
  });
});
