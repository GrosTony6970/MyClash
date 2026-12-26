/**
 * The brackets of `scripts/e2e-server-api-stub.mjs`: two Tournaments of `test-event` with a bracket of
 * four and a bronze bout, `epee-semis` with its semi-finals drawn and `epee-empty` with nobody in it.
 * `tests/a11y/motion-bracket.spec.ts` answers the browser's own reads with the same builder.
 */

/** The four Fighters, by the name of their Registration. Invented. */
const FIGHTERS = {
  ada: 'Ada Lovelace',
  mary: 'Mary Somerville',
  grace: 'Grace Hopper',
  emmy: 'Emmy Noether',
};

const PLACES = { sf1: [1, 1], sf2: [1, 2], final: [2, 1], bronze: [2, 2] };

const sideOf = (id) =>
  id
    ? {
        sideId: id,
        kind: 'individual',
        registrationId: id,
        teamId: null,
        name: FIGHTERS[id],
        clubAbbrev: null,
        colour: null,
      }
    : null;

/** One card: who is on it, and, once its bout is over, who won it (5 to 3). */
function slotOf(id, { red = null, blue = null, winner = null }) {
  const [round, position] = PLACES[id];
  const score = (side) => (winner ? (winner === side ? 5 : 3) : null);
  return {
    id,
    round,
    position,
    status: winner ? 'completed' : 'scheduled',
    matchId: null,
    redFighterName: red && FIGHTERS[red],
    blueFighterName: blue && FIGHTERS[blue],
    redClubAbbrev: null,
    blueClubAbbrev: null,
    redScore: red && score(red),
    blueScore: blue && score(blue),
    redRegistrationId: red,
    blueRegistrationId: blue,
    winnerRegistrationId: winner,
    redSideId: red,
    blueSideId: blue,
    winnerSideId: winner,
    red: sideOf(red),
    blue: sideOf(blue),
    source_a_ref: null,
    source_b_ref: null,
    liceName: null,
    // One referee, so that the board can be unfolded and folded.
    referees:
      id === 'sf1'
        ? [
            {
              role: 'arbitre_declarant',
              roleLabel: 'Arbitre déclarant',
              displayName: 'Rita Ref',
              status: 'confirmed',
              skillColor: 'slate',
            },
          ]
        : [],
  };
}

/** The part of a Tournament's page read that holds its bracket: `cards` by slot, the others empty. */
export const bracketOf = (cards) => ({
  bracketSlots: Object.keys(PLACES).map((id) => slotOf(id, cards[id] ?? {})),
  bracketSize: 4,
  bracketRounds: 2,
  phaseType: 'single_elim',
});

/** The semi-finals, before any bout. */
export const SEMI_FINALS = {
  sf1: { red: 'ada', blue: 'mary' },
  sf2: { red: 'grace', blue: 'emmy' },
};
