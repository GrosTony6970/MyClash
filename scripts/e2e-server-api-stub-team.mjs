/**
 * The team reads of `scripts/e2e-server-api-stub.mjs` (team Tournaments, slice 4 plan A6): the
 * teams of a team Tournament and a team's page, for the browser suite's look at the team page.
 * A path it does not know gets no answer (`null`), as in the stub it serves.
 *
 * Lyon, in the Team Open of `test-event`: Léa (1) has a public fighter page, Ben (2) has none,
 * number 3 is empty, Chloé is a Reserve and the captain. One bout won 5-3 against Paris, one to
 * come. Their ids (`team-bout-1`, `team-bout-2`) are their own: the stub answers `bout-1` and
 * `bout-2` as other bouts, so a later click on Lyon's bout never lands on an individual one. The
 * stub answers no read of these two; only their addresses are used. No id is shown on the page;
 * `sideId` only feeds its live part.
 */

const TEAM_OPEN = 'team-open';

const ok = (json) => ({ status: 200, json });

const LYON = {
  sideId: 'team-lyon',
  name: 'Lyon',
  slug: 'lyon',
  colour: 'teal',
  logoUrl: null,
  size: 3,
  captainName: 'Chloé Martin',
};

const MEMBERS = [
  { name: 'Léa Martin', position: 1, captain: false, fighterSlug: 'lea-martin' },
  { name: 'Ben Martin', position: 2, captain: false, fighterSlug: null },
  { name: 'Chloé Martin', position: null, captain: true, fighterSlug: null },
];

const PARIS = {
  sideId: 'team-paris',
  name: 'Paris',
  slug: 'paris',
  colour: 'amber',
  logoUrl: null,
  size: 3,
  captainName: null,
  members: [],
};

const bout = (over) => ({
  matchId: 'team-bout-1',
  roundCode: 'TEA-P1-M01',
  opponentName: 'Paris',
  opponentColour: 'amber',
  status: 'completed',
  outcome: 'win',
  ownScore: 5,
  opponentScore: 3,
  ownRoundsWon: null,
  opponentRoundsWon: null,
  ...over,
});

function lyonPage() {
  return {
    tournament: { name: 'Team Open', status: 'running' },
    team: { ...LYON, members: MEMBERS },
    bouts: [
      bout({}),
      bout({
        matchId: 'team-bout-2',
        status: 'scheduled',
        outcome: null,
        ownScore: 0,
        opponentScore: 0,
      }),
    ],
    scorers: {
      rows: [
        {
          name: 'Léa Martin',
          position: 1,
          removed: false,
          fighterSlug: 'lea-martin',
          scored: 3,
          taken: 2,
        },
        { name: 'Ben Martin', position: 2, removed: false, fighterSlug: null, scored: 1, taken: 1 },
        { name: null, position: null, removed: false, fighterSlug: null, scored: 0, taken: 0 },
      ],
      fromCards: 1,
      top: { scored: 3, names: ['Léa Martin'] },
    },
  };
}

/**
 * `rest` is what follows `/events/`: `[eventSlug, 'tournaments', tournamentSlug, 'teams', team?]`.
 * `readable` is the Event's slug when the caller may read it, else the stub's refusal (or null).
 */
export function teamAnswer(rest, readable) {
  if (typeof readable !== 'string') return readable;
  if (rest[2] !== TEAM_OPEN) return null;
  if (rest.length === 4) {
    return ok([
      { ...LYON, members: MEMBERS.map(({ fighterSlug: _link, ...member }) => member) },
      PARIS,
    ]);
  }
  if (rest.length === 5 && rest[4] === LYON.slug) return ok(lyonPage());
  return null;
}
