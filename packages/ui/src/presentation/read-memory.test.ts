import type { BoutTeam, BoutTeamAnswer } from '@myclash/types/lineups';
import type { Presentation, PresentedFighter, PresentedTeam } from '@myclash/types/presentation';
import { describe, expect, it } from 'vitest';
import {
  advanceRead,
  heldAnswer,
  landRead,
  NO_READ,
  outdateRead,
  pairOf,
  retryRead,
  type Pair,
  type ReadMemory,
} from './read-memory';

const fighter = (givenName: string, familyName: string): PresentedFighter => ({
  kind: 'fighter',
  givenName,
  familyName,
  photoUrl: null,
  club: null,
  text: null,
  medals: 5,
});
const says = (red: PresentedFighter, blue: PresentedFighter): Presentation => ({
  shown: true,
  red,
  blue,
  met: null,
});

const ANNA = fighter('Anna', 'Verdier');
const CHLOE = fighter('Chloé', 'Marchand');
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
const shownBy = (memory: ReadMemory) => heldAnswer(memory);

describe('pairOf', () => {
  it('is nothing for a bout that is not presented, or that does not wait for its start', () => {
    expect(pair({ presentable: false })).toBeNull();
    expect(pair({ presentable: undefined })).toBeNull();
    expect(pair({ status: 'running' })).toBeNull();
  });
});

describe('when the TV asks', () => {
  it('asks once, as soon as it holds a bout that can be presented, and not at each press', () => {
    const first = asked();
    expect(first.ask).toBe(1);
    expect(advanceRead(first, { pair: pair(), step: null })).toBe(first);

    const pressed = ([1, 2, 3, 4] as const).reduce(
      (memory, step) => advanceRead(memory, { pair: pair(), step }),
      landed(),
    );
    expect(pressed.ask).toBe(1);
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

  // A text changed at the last moment, or a part the server could not read: the first press repairs it.
  it('asks once more at the first step when its answer is old, and draws the old one meanwhile', () => {
    const old = outdateRead(landed(), 1);
    expect(old.ask).toBe(1);

    const first = advanceRead(old, { pair: FINAL, step: 1 });
    expect(first.ask).toBe(2);
    expect(shownBy(first)).not.toBeNull();
    expect(advanceRead(first, { pair: FINAL, step: 2 }).ask).toBe(2);
  });

  it('does not ask at the first step when its answer is fresh', () => {
    expect(advanceRead(landed(), { pair: FINAL, step: 1 }).ask).toBe(1);
  });

  // The rule is the FIRST step, as this TV sees it: an answer that gets old in the middle waits.
  it('does not ask again in the middle of a presentation', () => {
    const shown = outdateRead(advanceRead(landed(), { pair: FINAL, step: 1 }), 1);
    expect(advanceRead(shown, { pair: FINAL, step: 2 }).ask).toBe(1);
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
    const again = advanceRead(outdateRead(landed(), 1), { pair: FINAL, step: 1 });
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
    const again = advanceRead(outdateRead(landed(), 1), { pair: FINAL, step: 1 });
    expect(landRead(again, 2, says(ANNA, CHLOE)).late).toBeNull();
  });
});
