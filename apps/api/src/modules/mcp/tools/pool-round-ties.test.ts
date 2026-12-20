import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AskedPerson } from '../../persons/person-by-name';
import type { TieWords } from '../../phases/pool-rounds/round-cut';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { isRefusal } from './mcp-answer';
import { checkWithPicks } from './pool-round-ties';

/**
 * The ties of a draw, answered by name (slice S7; rulings 1062.5, M1, M7). Two Fighters are level for the
 * last place of round 2: Claude asks Marie who goes on, and never picks. Each person here is made up.
 */
const eid = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
type Tied = [n: number, name: string, club?: string | null];
const tie = (over: Partial<TieWords>, ...tied: Tied[]): TieWords => ({
  into: 'upper',
  part: 0,
  poolId: null,
  poolName: null,
  places: 1,
  entrantIds: tied.map(([n]) => eid(n)),
  names: tied.map(([, name]) => name),
  clubs: tied.map(([, , club]) => club ?? null),
  ...over,
});

/** An owner that answers the ties of each part in turn until its picks answer them all. */
function owner(...parts: TieWords[][]) {
  return vi.fn(async (picks: string[][] | undefined) => {
    const waits = parts.find((ties) => picks?.[ties[0]!.part] === undefined);
    if (waits) throw new ConflictException({ code: 'tie_at_cut', message: 'level', ties: waits });
    return 'checked';
  });
}
const names = (...of: string[]): AskedPerson[] => of.map((name) => ({ name }));

type Asked = { goesOn?: AskedPerson[]; goesOnLower?: AskedPerson[] };
const run = (ask: ReturnType<typeof owner>, asked: Asked, over: object = {}) =>
  checkWithPicks(ask, asked, { teams: false, levels: false, ...over });

/** The refusal's words, checked to hold no id and no address. */
async function refused(ask: ReturnType<typeof owner>, asked: Asked, over: object = {}) {
  const answer = await run(ask, asked, over);
  if (!isRefusal(answer)) throw new Error(`no refusal: ${JSON.stringify(answer)}`);
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}

const LEA: Tied = [1, 'Léa Roux'];
const TOM: Tied = [2, 'Tom Berger'];
const ANA: Tied = [3, 'Ana Costa'];
const JEAN_LYON: Tied = [4, 'Jean Martin', 'Lyon AMHE'];
const JEAN_TEST: Tied = [5, 'Jean Martin', 'Salle Test'];
const JEAN_NO_CLUB: Tied = [6, 'Jean Martin'];

describe('a round with no tie', () => {
  it('asks once, with no pick', async () => {
    const ask = owner();
    expect(await run(ask, {})).toEqual({ check: 'checked' });
    expect(ask.mock.calls).toEqual([[undefined]]);
  });

  it('a name for a tie that is not there refuses: it is never left out in silence', async () => {
    expect(await refused(owner(), { goesOn: names('Jean Martin') })).toBe(
      'In no tie for the last places: Jean Martin. The results say who goes on there. Call again ' +
        'without them.',
    );
  });
});

describe('a tie', () => {
  it('unanswered: who is level, for how many places, and to ask the person', async () => {
    expect(await refused(owner([tie({}, LEA, TOM)]), {})).toBe(
      'Fighters are level for the last places: 1 place for Léa Roux, Tom Berger. Ask the person who ' +
        'goes on: never choose yourself, nor go by the order of these names. Then call again with ' +
        '`goesOn`, one entry for each who takes a place: the `name` alone, and the club shown beside it, if any, in `club`.',
    );
  });

  it('every tie of the part at once, by Pool; its level, in a round with levels', async () => {
    const ties = [
      tie({ poolId: eid(90), poolName: 'Gold' }, LEA, TOM),
      tie({ poolId: eid(91), poolName: 'Pool 2', places: 2 }, ANA, JEAN_LYON, JEAN_TEST),
    ];
    expect(await refused(owner(ties), {}, { levels: true })).toContain(
      'Fighters are level for the last places of the Upper level: Gold, 1 place for Léa Roux, Tom ' +
        'Berger; Pool 2, 2 places for Ana Costa, Jean Martin (Lyon AMHE), Jean Martin (Salle Test). ',
    );
    const lower = ties.map((each) => ({ ...each, into: 'lower' as const }));
    const words = await refused(owner(lower), {}, { levels: true });
    expect(words).toContain('of the Lower level');
    expect(words).toContain('call again with `goesOnLower`');
    // Each Pool's tie is answered from the one list, in any order.
    const ask = owner(ties);
    const goesOn = [
      ...names('COSTA ana', 'tom berger'),
      { name: 'Jean Martin', club: 'lyon amhe' },
    ];
    expect(await run(ask, { goesOn })).toEqual({
      check: 'checked',
      tiePicks: [[eid(2), eid(3), eid(4)]],
    });
  });

  it.each([
    ['too many', names('Léa Roux', 'Tom Berger')],
    ['a name of nobody there', names('Léa Rou')],
  ])('answered with %s: refused again, and no pick is sent', async (_what, goesOn) => {
    const ask = owner([tie({}, LEA, TOM)]);
    expect(await refused(ask, { goesOn })).toContain('1 place for Léa Roux, Tom Berger');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('answered with a name beside the tie: says which one is not level there', async () => {
    const words = await refused(owner([tie({ places: 2 }, LEA, TOM, ANA)]), {
      goesOn: names('Léa Roux', 'Nils Berg', 'x@example.org'),
    });
    expect(words).toContain('Not level there: Nils Berg, name 3 of the list.');
  });

  it('answered whole, with one more name in no tie: refused', async () => {
    const goesOn = names('Léa Roux', 'Nils Berg');
    expect(await refused(owner([tie({}, LEA, TOM)]), { goesOn })).toBe(
      'In no tie for the last places: Nils Berg. The results say who goes on there. Call again ' +
        'without them.',
    );
  });

  it('one person named twice is one pick', async () => {
    const ask = owner([tie({}, LEA, TOM)]);
    expect(await run(ask, { goesOn: names('Léa Roux', 'roux lea') })).toMatchObject({
      tiePicks: [[eid(1)]],
    });
  });
});

describe('two of one name in a tie', () => {
  const ties = [tie({}, JEAN_LYON, JEAN_NO_CLUB, LEA)];

  it('need their club', async () => {
    expect(await refused(owner(ties), { goesOn: names('Jean Martin') })).toContain(
      'Several of one name: Jean Martin (Lyon AMHE or no club). Say which with `club`.',
    );
  });

  it.each([
    ['Lyon AMHE', eid(4)],
    ['no club', eid(6)],
  ])('%s says which', async (club, picked) => {
    const goesOn = [{ name: 'Jean Martin', club }];
    expect(await run(owner(ties), { goesOn })).toMatchObject({ tiePicks: [[picked]] });
  });

  it('an abbreviation is no club’s name', async () => {
    const goesOn = [{ name: 'Jean Martin', club: 'LAMHE' }];
    expect(await refused(owner(ties), { goesOn })).toContain(
      'With another club there: Jean Martin (Lyon AMHE or no club).',
    );
  });

  it.each<[string, Tied, Tied]>([
    ['in one club', JEAN_LYON, [7, 'MARTIN Jean', 'Lyon AMHE']],
    ['with no club', JEAN_NO_CLUB, [7, 'Jean Martin']],
    ['one in a club that cannot be shown', JEAN_LYON, [7, 'Jean Martin', 'a@example.org']],
  ])('%s: picked in MyClash, whatever the answer', async (_what, one, other) => {
    const words = await refused(owner([tie({}, one, other, LEA)]), { goesOn: names('Léa Roux') });
    expect(words).toBe(
      'Fighters are level for the last places, and MyClash cannot show or tell apart some of them ' +
        'here. Pick who goes on on the Pools page of MyClash, and draw the round there.',
    );
  });

  it('a name that cannot be shown: picked in MyClash', async () => {
    expect(await refused(owner([tie({}, LEA, [7, `Tom ${eid(7)}`])]), {})).toContain(
      'on the Pools page of MyClash',
    );
  });
});

describe('ties line by line', () => {
  it('a tie at the second part only: an empty pick stands before it', async () => {
    const ask = owner([tie({ part: 1 }, LEA, TOM)]);
    expect(await run(ask, { goesOn: names('Tom Berger') })).toEqual({
      check: 'checked',
      tiePicks: [[], [eid(2)]],
    });
    expect(ask.mock.calls).toEqual([[undefined], [[[], [eid(2)]]]]);
  });

  it('two parts of one level, from one list; the second says to keep the names given', async () => {
    const parts = [[tie({}, LEA, TOM)], [tie({ part: 1 }, ANA, JEAN_LYON)]];
    expect(await refused(owner(...parts), { goesOn: names('Léa Roux') })).toBe(
      'Fighters are level for the last places: 1 place for Ana Costa, Jean Martin (Lyon AMHE). Ask ' +
        'the person who goes on: never choose yourself, nor go by the order of these names. Then call again with ' +
        '`goesOn`, one entry for each who takes a place: the `name` alone, and the club shown beside it, if any, in `club`. Give again the names you gave before, too.',
    );
    const goesOn = names('Ana Costa', 'Léa Roux');
    expect(await run(owner(...parts), { goesOn })).toMatchObject({
      tiePicks: [[eid(1)], [eid(3)]],
    });
  });

  // Léa loses the tie for the Upper level, and is in the one for the Lower level.
  it('one person in both levels’ ties: each level has its list', async () => {
    const parts = [[tie({}, LEA, TOM)], [tie({ part: 1, into: 'lower', places: 1 }, LEA, ANA)]];
    const asked = { goesOn: names('Tom Berger'), goesOnLower: names('Léa Roux') };
    expect(await run(owner(...parts), asked, { levels: true })).toMatchObject({
      tiePicks: [[eid(2)], [eid(1)]],
    });
    // The Upper list does not answer the Lower tie, and is not said to be wrong for it.
    const words = await refused(owner(...parts), { goesOn: names('Tom Berger') }, { levels: true });
    expect(words).toContain('1 place for Léa Roux, Ana Costa');
    expect(words).not.toContain('Not level there');
    // Tom answered the Upper tie: without him again, the Upper tie would be asked once more.
    expect(words).toContain(
      'Then call again with `goesOnLower`, one entry for each who takes a place: the `name` alone, ' +
        'and the club shown beside it, if any, in `club`. Give again the names you gave before, ' +
        'too, in `goesOn` and in `goesOnLower`.',
    );
  });

  it('a list for a level with no tie refuses', async () => {
    const asked = { goesOn: names('Tom Berger'), goesOnLower: names('Ana Costa') };
    expect(await refused(owner([tie({}, LEA, TOM)]), asked, { levels: true })).toBe(
      'In no tie for the last places of the Lower level: Ana Costa. The results say who goes on there. ' +
        'Call again without them.',
    );
  });
});

describe('teams', () => {
  const ties = [tie({}, [1, 'Les Épées A'], [2, 'Les Épées B'])];
  it('by name, whatever the case and the accents, and never by their words in another order', async () => {
    const ask = () => owner(ties);
    expect(await run(ask(), { goesOn: names('les epees b') }, { teams: true })).toMatchObject({
      tiePicks: [[eid(2)]],
    });
    expect(await refused(ask(), { goesOn: names('B les épées') }, { teams: true })).toContain(
      'Teams are level for the last places: 1 place for Les Épées A, Les Épées B.',
    );
  });

  it('two of one name: picked in MyClash', async () => {
    const twins = [tie({}, [1, 'Les Épées'], [2, 'les epees'])];
    expect(await refused(owner(twins), {}, { teams: true })).toContain(
      'Teams are level for the last places, and MyClash cannot show or tell apart some of them here.',
    );
  });
});

describe('any other refusal', () => {
  it('passes as it was thrown, also after a pick', async () => {
    const stale = new ConflictException({ code: 'tie_pick_stale', message: 'x' });
    const ask = vi
      .fn()
      .mockRejectedValueOnce(
        new ConflictException({ code: 'tie_at_cut', ties: [tie({}, LEA, TOM)] }),
      )
      .mockRejectedValue(stale);
    await expect(run(ask, { goesOn: names('Léa Roux') })).rejects.toBe(stale);
  });

  it('a tie asked again at a part that was answered does not turn for ever', async () => {
    const again = new ConflictException({ code: 'tie_at_cut', ties: [tie({}, LEA, TOM)] });
    const ask = vi.fn().mockRejectedValue(again);
    await expect(run(ask, { goesOn: names('Léa Roux') })).rejects.toBe(again);
    expect(ask).toHaveBeenCalledTimes(2);
  });
});
