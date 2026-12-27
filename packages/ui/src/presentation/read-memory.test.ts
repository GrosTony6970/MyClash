import type { BoutTeam, BoutTeamAnswer } from '@myclash/types/lineups';
import type { Presentation, PresentedFighter, PresentedTeam } from '@myclash/types/presentation';
import { describe, expect, it } from 'vitest';
import {
  advanceRead,
  heldAnswer,
  landRead,
  NO_READ,
  pairOf,
  rereadText,
  retryRead,
  type Pair,
  type ReadMemory,
} from './read-memory';

const fighter = (
  givenName: string,
  familyName: string,
  text: string | null = null,
): PresentedFighter => ({
  kind: 'fighter',
  givenName,
  familyName,
  photoUrl: null,
  club: null,
  text,
  medals: 5,
});
const says = (red: PresentedFighter, blue: PresentedFighter): Presentation => ({
  shown: true,
  red,
  blue,
  met: null,
});

const ANNA = fighter('Anna', 'Verdier', 'Left-handed.');
const CHLOE = fighter('Chloé', 'Marchand', 'Third final in a row.');
const ZOE = fighter('Zoé', 'Lambert');

const pair = (more: Partial<Parameters<typeof pairOf>[0]> = {}): Pair | null =>
  pairOf({
    id: 'final',
    status: 'scheduled',
    presentable: true,
    redSideId: 'reg-anna',
    blueSideId: 'reg-chloe',
    redFighterName: 'Anna Verdier',
    blueFighterName: 'Chloé Marchand',
    ...more,
  });
const FINAL = pair();
/** The semi-final is corrected: Zoé takes the red side. */
const CORRECTED = pair({ redSideId: 'reg-zoe', redFighterName: 'Zoé Lambert' });

const asked = (step: 1 | 2 | 3 | 4 | null = null) => advanceRead(NO_READ, { pair: FINAL, step });
const landed = () => landRead(asked(), asked().ask, says(ANNA, CHLOE));
/** At this step, with the answer that was asked at the start. */
const presented = (step: 1 | 2 | 3 | 4) =>
  landRead(advanceRead(landed(), { pair: FINAL, step }), 2, says(ANNA, CHLOE));
const shownBy = (memory: ReadMemory) => heldAnswer(memory);

describe('pairOf', () => {
  it('is nothing for a bout that is not presented, or that does not wait for its start', () => {
    expect(pair({ presentable: false })).toBeNull();
    expect(pair({ presentable: undefined })).toBeNull();
    expect(pair({ status: 'running' })).toBeNull();
  });
});

describe('when the TV asks', () => {
  it('asks as soon as it holds a bout that can be presented, and then at the first press alone', () => {
    const first = asked();
    expect(first.ask).toBe(1);
    expect(advanceRead(first, { pair: pair(), step: null })).toBe(first);

    const pressed = ([1, 2, 3, 4] as const).reduce(
      (memory, step) => advanceRead(memory, { pair: pair(), step }),
      landed(),
    );
    expect(pressed.ask).toBe(2);
  });

  it('asks again after a read that failed, unless another question is out already', () => {
    expect(retryRead(asked(), 1).ask).toBe(2);
    const corrected = advanceRead(asked(), { pair: CORRECTED, step: null });
    expect(retryRead(corrected, 1)).toBe(corrected);
  });

  it('does not ask for a bout that cannot be presented', () => {
    expect(advanceRead(NO_READ, { pair: null, step: null }).ask).toBe(0);
  });

  it('asks again when a side changes, and when another bout takes the screen', () => {
    expect(advanceRead(landed(), { pair: CORRECTED, step: 2 }).ask).toBe(2);
    expect(advanceRead(landed(), { pair: pair({ id: 'bronze' }), step: null }).ask).toBe(2);
  });

  it('asks again for a bout that was started and is put back to its start', () => {
    const started = advanceRead(landed(), { pair: null, step: null });
    expect(started.ask).toBe(1);
    expect(advanceRead(started, { pair: FINAL, step: null }).ask).toBe(2);
  });

  // "Stop", then "Present" again: it is another presentation, whatever the age of the answer.
  it('asks at every start of a presentation, and not at a step in its middle', () => {
    const stopped = advanceRead(presented(1), { pair: FINAL, step: null });
    expect(stopped.ask).toBe(2);
    const again = advanceRead(stopped, { pair: FINAL, step: 1 });
    expect(again.ask).toBe(3);
    expect(advanceRead(again, { pair: FINAL, step: 2 }).ask).toBe(3);
  });
});

/** The organiser hides or replaces a text: the hall must not see the old one (ruling 1825). */
describe('the text on the screen', () => {
  const without = (side: PresentedFighter) => ({ ...side, text: null });
  const reread = (memory: ReadMemory) => rereadText(memory, memory.ask);

  // The answer was read ahead when the semi-final ended, ten minutes before.
  it('waits for an answer asked after the start: the name and the numbers do not', () => {
    const start = advanceRead(landed(), { pair: FINAL, step: 1 });
    expect(shownBy(start)).toStrictEqual(says(without(ANNA), without(CHLOE)));
    // The answer to the question before the start is dropped, if it was still out.
    expect(landRead(start, 1, says(ANNA, CHLOE))).toBe(start);
    expect(shownBy(landRead(start, 2, says(ANNA, CHLOE)))).toStrictEqual(says(ANNA, CHLOE));
  });

  it('stays away while that answer fails, through its next questions and the next steps', () => {
    const start = advanceRead(landed(), { pair: FINAL, step: 1 });
    const failed = advanceRead(retryRead(start, 2), { pair: FINAL, step: 2 });
    expect(failed.ask).toBe(3);
    expect(shownBy(failed)).toStrictEqual(says(without(ANNA), without(CHLOE)));
  });

  it('is asked for again after "Stop" and "Present"', () => {
    const stopped = advanceRead(presented(1), { pair: FINAL, step: null });
    const again = advanceRead(stopped, { pair: FINAL, step: 1 });
    expect(shownBy(again)).toStrictEqual(says(without(ANNA), without(CHLOE)));
  });

  // The bronze bout took the screen, its answer never came, and the final is back.
  it('does not come back with a bout that comes back in the middle of its presentation', () => {
    const bronze = advanceRead(presented(2), { pair: pair({ id: 'bronze' }), step: 1 });
    const back = advanceRead(bronze, { pair: FINAL, step: 3 });
    expect(shownBy(back)).toStrictEqual(says(without(ANNA), without(CHLOE)));
  });

  it('is asked for again while a step is on the screen, once the last question is answered', () => {
    const shown = presented(1);
    expect(shown.answered).toBe(2);
    expect(reread(shown).ask).toBe(3);
    // One that is out is not asked over: the first answer of a busy server takes a dozen seconds.
    expect(reread(reread(shown)).ask).toBe(3);
    expect(rereadText(shown, 1)).toBe(shown);
    expect(reread(advanceRead(shown, { pair: FINAL, step: null })).ask).toBe(2);
    expect(reread(landed()).ask).toBe(1);
  });

  it('changes or goes with that answer, and nothing else does', () => {
    const asking = reread(presented(1));
    // The question itself takes nothing away.
    expect(shownBy(asking)).toStrictEqual(says(ANNA, CHLOE));

    // A part of the numbers could not be read this time: what the hall reads stays.
    const { medals: _medals, ...lost } = without(ANNA);
    const hidden = landRead(asking, 3, says(lost, { ...CHLOE, text: 'Champion.' }));
    expect(shownBy(hidden)).toStrictEqual(says(without(ANNA), { ...CHLOE, text: 'Champion.' }));
    expect(hidden.answered).toBe(3);
  });

  it('comes in still with that answer, until the next step', () => {
    expect(presented(1).still).toBe(false);
    const changed = landRead(reread(presented(1)), 3, says(ANNA, CHLOE));
    expect(changed.still).toBe(true);
    expect(advanceRead(changed, { pair: FINAL, step: 2 }).still).toBe(false);
  });

  // The question for the text is out when a side is corrected: the next answer is a whole one.
  it('a corrected side asks for the whole answer again', () => {
    const corrected = advanceRead(reread(presented(1)), { pair: CORRECTED, step: 1 });
    expect(shownBy(landRead(corrected, 4, says(ZOE, CHLOE)))).toStrictEqual(says(ZOE, CHLOE));
    const failed = retryRead(reread(presented(1)), 3);
    expect(landRead(failed, 4, says(ANNA, CHLOE)).still).toBe(true);
  });

  // The profile was closed to the public since: its numbers must go too.
  it('is alone in a next answer: the one of another start is taken whole', () => {
    const read = landRead(reread(presented(1)), 3, says(ANNA, CHLOE));
    const stopped = advanceRead(read, { pair: FINAL, step: null });
    const again = advanceRead(stopped, { pair: FINAL, step: 1 });
    const { medals: _medals, ...closed } = ANNA;
    const answer = landRead(again, 4, says(closed, CHLOE));
    expect(shownBy(answer)).toStrictEqual(says(closed, CHLOE));
    expect(answer.still).toBe(false);
  });

  // The server's word came for another pair: this TV learns of the change by its own read.
  it('goes with an answer that says nothing of it: another name on the server, or no presentation', () => {
    const again = rereadText(presented(1), 2);
    const corrected = says(fighter('Anna', 'Verdierre'), CHLOE);
    for (const answer of [corrected, { shown: false } as const]) {
      const after = shownBy(landRead(again, again.ask, answer));
      expect(after).toMatchObject({ red: { ...ANNA, text: null }, blue: { ...CHLOE, text: null } });
    }
  });

  it('goes on asking after an answer that says nothing of the two sides', () => {
    const start = advanceRead(landed(), { pair: FINAL, step: 1 });
    const nothing = landRead(start, 2, { shown: false });
    expect(nothing.answered).toBe(2);
    expect(reread(nothing).ask).toBe(3);
    const other = landRead(start, 2, says(ZOE, CHLOE));
    expect(shownBy(other)).toStrictEqual(says(without(ANNA), without(CHLOE)));
  });
});

/** Lyon Blades against Dijon Sabres: a roster can change while the step is on the screen. */
describe('two teams', () => {
  const roster = (...names: string[]): BoutTeam => ({
    size: names.length,
    members: names.map((name, at) => ({ teamSlotId: `s-${at}`, position: at + 1, name })),
  });
  const LYON = roster('Anna Verdier', 'Ben Morel');
  const teams = (redTeam: BoutTeamAnswer): Pair | null =>
    pair({
      redFighterName: 'Lyon Blades',
      blueFighterName: 'Dijon Sabres',
      redTeam,
      blueTeam: roster('Yann Roux'),
    });
  const team = (name: string): PresentedTeam => ({
    kind: 'team',
    name,
    colour: null,
    logoUrl: null,
    members: [],
  });
  const TEAMS: Presentation = {
    shown: true,
    red: team('Lyon Blades'),
    blue: team('Dijon Sabres'),
    met: null,
  };
  const held = () => landRead(advanceRead(NO_READ, { pair: teams(LYON), step: 1 }), 1, TEAMS);

  it('draws the answer about the two teams on the screen', () => {
    expect(shownBy(held())).toBe(TEAMS);
  });

  it('asks again for the photo of who took a number, and keeps the answer about the others', () => {
    const corrected = advanceRead(held(), {
      pair: teams(roster('Zoé Lambert', 'Ben Morel')),
      step: 1,
    });
    expect(corrected.ask).toBe(2);
    expect(shownBy(corrected)).toBe(TEAMS);
    // Two who change numbers are another roster too.
    const swapped = advanceRead(held(), {
      pair: teams(roster('Ben Morel', 'Anna Verdier')),
      step: 1,
    });
    expect(swapped.ask).toBe(2);
  });

  it('is not asked for a text: a team has none', () => {
    const shown = held();
    expect(rereadText(shown, 1)).toBe(shown);
  });

  // The answer landed at step 1, and the names on the screen keep their lines until the next step.
  it('keeps the lines of the other names when one Fighter is replaced', () => {
    const roux = teams(roster('Zoé Lambert', 'Ben Morel'));
    expect(advanceRead(held(), { pair: roux, step: 1 }).late).toBe(1);
    expect(advanceRead(held(), { pair: roux, step: 2 }).late).toBeNull();
  });

  it('does not ask when the same roster is read again, nor for a Reserve', () => {
    const again = { ...LYON, members: [...LYON.members] };
    expect(advanceRead(held(), { pair: teams(again), step: 1 }).ask).toBe(1);
    const reserve = { teamSlotId: 's-9', position: null, name: 'Rosa Roux' };
    const more = { ...LYON, members: [...LYON.members, reserve] };
    expect(advanceRead(held(), { pair: teams(more), step: 1 }).ask).toBe(1);
  });

  // The rosters could not be read this time: nobody left.
  it('does not ask when a read says nothing of the roster, nor at the next one that does', () => {
    const lost = advanceRead(held(), { pair: teams('unknown'), step: 1 });
    expect(lost.ask).toBe(1);
    expect(advanceRead(lost, { pair: teams(LYON), step: 2 }).ask).toBe(1);
  });
});

describe('which answer is drawn', () => {
  it('draws the answer that landed for the two sides on the screen', () => {
    expect(shownBy(asked())).toBeNull();
    expect(shownBy(landed())).toMatchObject({ red: ANNA, blue: CHLOE });
  });

  // Review Focus 1: never the new name over the old numbers.
  it("does not draw the old answer once a side is corrected, until the new side's lands", () => {
    const corrected = advanceRead(landed(), { pair: CORRECTED, step: 2 });
    expect(shownBy(corrected)).toBeNull();
    expect(shownBy(landRead(corrected, 2, says(ZOE, CHLOE)))).toMatchObject({ red: ZOE });
  });

  it('drops the answer to an older question', () => {
    // About the same two Fighters: nothing but its number says that it is the old one.
    const again = advanceRead(landed(), { pair: FINAL, step: 1 });
    expect(again.ask).toBe(2);
    expect(landRead(again, 1, says({ ...ANNA, medals: 4 }, CHLOE))).toBe(again);
  });

  // The server reads the sides again: it can know the correction before this TV does.
  it('drops an answer about another pair than the one on the screen', () => {
    expect(shownBy(landRead(asked(2), 1, says(ZOE, CHLOE)))).toBeNull();
    expect(shownBy(landRead(asked(2), 1, says(ANNA, ZOE)))).toBeNull();
  });

  it('draws nothing of a bout that the server does not present', () => {
    expect(shownBy(landRead(asked(1), 1, { shown: false }))).toBeNull();
  });
});

/** An answer that comes in while the hall reads the name must not break its lines another way. */
describe('late: the step that was drawn before the first answer landed', () => {
  it('is the step on the screen when the first answer of the pair lands, until the next step', () => {
    const memory = landRead(asked(2), 1, says(ANNA, CHLOE));
    expect(memory.late).toBe(2);
    expect(advanceRead(memory, { pair: FINAL, step: 3 }).late).toBeNull();
  });

  it('is nothing when the answer was there before the first press, or is only a newer one', () => {
    expect(landed().late).toBeNull();
    expect(presented(1).late).toBeNull();
  });
});
