import { describe, expect, it } from 'vitest';
import { LYON_A, P, PARIS_B, person } from './team-drafts.fixtures';
import { askOf, draftOf, refusalsOf, wordsOf, type World } from './teams-save.fixtures';
import type { TeamAsk } from './teams-save-draft';

/**
 * A team that breaks a Team rule (slice S9; rulings 1077, 1080.6, 1080.7): refused first, with the rule and
 * who breaks it; drafted only with that rule in `accept`, and the draft holds the finding she was shown.
 */
const lyon = (over: Partial<TeamAsk>) => askOf(LYON_A, 'Lyon A', over);
const paris = (over: Partial<TeamAsk>) => askOf(PARIS_B, 'Paris B', over);
const seat = (n: number, personId: string) => ({ seat: n, personId });
const ruled = (...team_rules: object[]): World => ({ tournament: { team_rules } });

const ONE_CLUB = ruled({ kind: 'club_same', min: 3 });
/** Nils of Paris takes the seat of Paul of Lyon. */
const NILS_IN = { remove: [P.paul], seats: [seat(2, P.nils)] };
const ASK_FIRST =
  'Nothing is drafted. Tell the person which rule it is, and ask whether they accept the team as it is. ' +
  'Only after a clear yes, call again with that rule in `accept` of that team.';

describe('a rule that a team breaks', () => {
  it('refuses first, names the rule, and says how the organiser accepts it', async () => {
    expect(await refusalsOf(ONE_CLUB, lyon(NILS_IN))).toEqual([
      'Lyon A breaks a team rule: 2 of one Club on the seats: at least 3. (`club_same`: the person may ' +
        `accept it) ${ASK_FIRST}`,
    ]);
  });

  it('accepted: the draft holds the finding, and the words say "accepted although"', async () => {
    const draft = await draftOf(ONE_CLUB, lyon({ ...NILS_IN, accept: ['club_same'] }));
    expect(draft.teams[0]!.rules).toEqual([
      {
        kind: 'club_same',
        status: 'breaks',
        numbers: { best: 2, min: 3 },
        reason: null,
        people: [],
        accepted: 'now',
      },
    ]);
    expect(wordsOf(draft).teams[0]!.rules).toMatchObject([
      { words: 'accepted although: 2 of one Club on the seats: at least 3.' },
    ]);
  });

  it('is said of every team of the list at once, and one accepted leaves the other', async () => {
    const jeans = askOf(null, 'Nice', { people: [P.jeanLyon, P.jeanParis, P.zoe] });
    const [words] = await refusalsOf(ONE_CLUB, lyon(NILS_IN), jeans);
    expect(words).toMatch(/^Lyon A breaks a team rule: .* Nice breaks a team rule: 1 of one Club/);
    const [left] = await refusalsOf(ONE_CLUB, lyon({ ...NILS_IN, accept: ['club_same'] }), jeans);
    expect(left).toMatch(/^Nice breaks a team rule/);
  });

  it('one of two rules accepted: only the other is asked', async () => {
    const world = ruled({ kind: 'club_same', min: 3 }, { kind: 'reserves', max: 0 });
    const [words] = await refusalsOf(world, lyon({ ...NILS_IN, accept: ['club_same'] }));
    expect(words).toMatch(/^Lyon A breaks a team rule: 1 Reserves: at most 0\. \(`reserves`/);
  });

  it('names who breaks it, each with their id beside the name in the draft', async () => {
    const world = {
      ...ruled({ kind: 'member_rating', max: 1600, unratedAs: 1700 }),
      // Nobody of them has a HEMA Ratings id: each counts as 1700.
      lyon: { seats: ['marc' as const] },
    };
    const ask = lyon({ seats: [seat(2, P.jeanLyon)] });
    expect((await refusalsOf(world, ask))[0]).toMatch(
      /^Lyon A breaks a team rule: Marc Duval, Jean Martin \(Lyon AMHE\): rating above 1600\./,
    );
    const draft = await draftOf(world, { ...ask, accept: ['member_rating'] });
    expect(draft.teams[0]!.rules[0]!.people).toEqual([person('marc'), person('jeanLyon')]);
  });

  // Asked "do you accept it?", she says yes, and is asked again for ever.
  it('a size before the first Match cannot be accepted: another size is asked, never a yes', async () => {
    const world = ruled({ kind: 'size', min: 4 });
    for (const accept of [[], ['size' as const]]) {
      expect(await refusalsOf(world, paris({ seats: [seat(3, P.nils)], accept }))).toEqual([
        'Paris B breaks a team rule: Size 3: from 4 to 10. (nobody can accept this before its first ' +
          'Match: change the size) Nothing is drafted. Tell the person which rule it is, and ask for ' +
          'another size (`size`): never ask whether they accept this one.',
      ]);
    }
  });

  it('a size nobody can accept beside a rule they may: each its own way out', async () => {
    const world = ruled({ kind: 'size', min: 4 }, { kind: 'club_same', min: 3 });
    expect(await refusalsOf(world, lyon(NILS_IN))).toEqual([
      'Lyon A breaks a team rule: Size 3: from 4 to 10. (nobody can accept this before its first Match: ' +
        'change the size) 2 of one Club on the seats: at least 3. (`club_same`: the person may accept ' +
        'it) Nothing is drafted. Tell the person which rules they are. Where nobody can accept the ' +
        'size, ask for another one (`size`). For the others, ask whether they accept the team as it ' +
        'is: only after a clear yes, call again with them in `accept` of that team.',
    ]);
  });

  it('a stored team accepted for a size nobody can accept, or a rule an empty seat can meet: why', async () => {
    const world = ruled({ kind: 'size', min: 4 }, { kind: 'club_same', min: 3 });
    expect(await refusalsOf(world, paris({ accept: ['size', 'club_same', 'women'] }))).toEqual([
      'Paris B: Size 3: from 4 to 10. Nobody can accept this before its first Match: ask for another ' +
        'size (`size`).',
      'Paris B: 2 of one Club on the seats: at least 3. An empty seat can still meet this rule, so ' +
        'there is nothing to accept.',
      'Nothing to accept on Paris B for women: it meets that rule, it was accepted already, or the ' +
        'Tournament has no such rule.',
    ]);
  });

  it('a stored team is accepted by its name alone', async () => {
    const world: World = { ...ONE_CLUB, lyon: { seats: ['marc', 'paul', 'nils'] } };
    const draft = await draftOf(world, lyon({ accept: ['club_same'] }));
    expect(draft.teams[0]).toMatchObject({
      savesRoster: false,
      rules: [{ kind: 'club_same', accepted: 'now' }],
    });
  });

  it('nothing to accept, and rules that cannot be read, are said', async () => {
    const [idle] = await refusalsOf(ONE_CLUB, lyon({ seed: 1, accept: ['club_same', 'women'] }));
    expect(idle).toMatch(/^Nothing to accept on Lyon A for club_same, women: it meets that rule/);
    const unreadable = { tournament: { team_rules: 'broken' } };
    const [words] = await refusalsOf(unreadable, lyon({ seed: 1, accept: ['club_same'] }));
    expect(words).toMatch(/^MyClash cannot read the team rules of this Tournament/);
    const draft = await draftOf(unreadable, lyon({ seed: 1 }));
    expect(wordsOf(draft).rulesUnreadable).toBe(true);
  });

  it('a rule an empty seat can still meet, or that misses data, refuses nothing and is said', async () => {
    const world = ruled(
      { kind: 'club_same', min: 3 },
      { kind: 'member_rating', max: 1600, unratedAs: 1000 },
    );
    const people = { nils: { hema_ratings_id: 'hr-1' } };
    const draft = await draftOf({ ...world, people }, askOf(null, 'Nice', { people: [P.nils] }));
    const [team] = wordsOf(draft).teams;
    expect(team!.rules.map(({ status, accepted }) => [status, accepted])).toEqual([
      ['incomplete', null],
      ['missing', null],
    ]);
    // No snapshot of HEMA Ratings on this server yet.
    expect(team!.ratingsNotRead).toBe(true);
  });
});

describe('the women rule (ruling 1080.7)', () => {
  const men = Object.fromEntries(
    (['marc', 'paul', 'hugo', 'nils'] as const).map((who) => [who, { gender_category: 'man' }]),
  );
  const world: World = { ...ruled({ kind: 'women', min: 1 }), people: men };

  it('says how many, and names nobody: in the refusal, in the draft and in its words', async () => {
    const [words] = await refusalsOf(world, lyon(NILS_IN));
    expect(words).toContain('Women on the seats: 0; at least 1.');
    expect(words).not.toMatch(/Nils|Marc|Hugo|Faure/);
    const draft = await draftOf(world, lyon({ ...NILS_IN, accept: ['women'] }));
    expect(draft.teams[0]!.rules).toMatchObject([{ kind: 'women', people: [], accepted: 'now' }]);
    expect(wordsOf(draft).teams[0]!.rules[0]!.words).toBe(
      'accepted although: Women on the seats: 0; at least 1.',
    );
  });

  // Nils comes onto the team; or he is on it already, and the team takes a seed.
  it.each<[string, World, Partial<TeamAsk>]>([
    ['who comes', {}, NILS_IN],
    ['who stays', { lyon: { seats: ['marc', 'nils', 'hugo'] } }, { seed: 1 }],
  ])('never says whose gender is not known: %s', async (_, more, ask) => {
    const unknown = { ...world, ...more, people: { ...men, nils: { gender_category: null } } };
    const draft = await draftOf(unknown, lyon(ask));
    expect(draft.teams[0]!.rules).toEqual([
      {
        kind: 'women',
        status: 'missing',
        numbers: { count: 0, min: 1 },
        reason: 'gender_unknown',
        people: [],
        accepted: null,
      },
    ]);
    expect(wordsOf(draft).teams[0]!.rules[0]!.words).toBe(
      'Women on the seats: 0; at least 1. The gender of somebody on a seat is not known.',
    );
  });
});
