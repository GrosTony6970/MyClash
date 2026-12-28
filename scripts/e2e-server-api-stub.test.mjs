import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import { answerFor, startServerApiStub } from './e2e-server-api-stub.mjs';

/**
 * The stub answers the reads a web-public page makes on the server, in the
 * browser suite. Two rules matter more than its fixtures: a path it does not
 * know gets NO answer (older stories need "the read never lands"), and a draft
 * Event is shown only to a request that carries a login.
 */

const LOGIN = 'mc_locale=fr; sb-access-token=abc';

test('a known Event answers its row', () => {
  const answer = answerFor('GET', '/api/v1/events/test-event', undefined);
  assert.equal(answer.status, 200);
  assert.equal(answer.json.name, 'Open de Lyon');
  assert.equal(answer.json.status, 'running');
  assert.equal(answer.json.id, 'ev-test');
});

test('an unknown Event is a 404, and a broken one a 500', () => {
  assert.equal(answerFor('GET', '/api/v1/events/no-such-event', undefined).status, 404);
  assert.equal(answerFor('GET', '/api/v1/events/broken-event', LOGIN).status, 500);
});

test('a draft Event is a 404 without a login and its row with one', () => {
  assert.equal(answerFor('GET', '/api/v1/events/draft-event', undefined).status, 404);
  assert.equal(answerFor('GET', '/api/v1/events/draft-event', 'mc_locale=fr').status, 404);
  assert.equal(answerFor('GET', '/api/v1/events/draft-event', LOGIN).json.status, 'draft');
});

test("a draft Event's lists refuse a read that carries no login", () => {
  for (const path of [
    '/api/v1/events/ev-draft/tournaments',
    '/api/v1/events/draft-event/participants',
    '/api/v1/events/draft-event/public-workshops',
    '/api/v1/events/draft-event/live-state',
    '/api/v1/events/slug/draft-event/venues',
  ]) {
    assert.equal(answerFor('GET', path, undefined).status, 404, path);
    assert.equal(answerFor('GET', path, LOGIN).status, 200, path);
  }
});

test("a Tournament's page read answers its row, by the Event's slug and its own", () => {
  const path = '/api/v1/events/test-event/tournaments/longsword-open/standings';
  const { tournament, pools } = answerFor('GET', path, undefined).json;
  assert.equal(tournament.name, 'Longsword Open');
  assert.equal(tournament.status, 'running');
  assert.deepEqual(tournament.rulesetRepins, []);
  assert.deepEqual(pools, []);
});

test('a draft Tournament, and a Tournament of a draft Event, need a login', () => {
  for (const path of [
    '/api/v1/events/test-event/tournaments/sabre-draft/standings',
    '/api/v1/events/draft-event/tournaments/longsword-open/standings',
  ]) {
    assert.equal(answerFor('GET', path, undefined).status, 404, path);
    assert.equal(answerFor('GET', path, LOGIN).status, 200, path);
  }
  const draft = answerFor(
    'GET',
    '/api/v1/events/test-event/tournaments/sabre-draft/standings',
    LOGIN,
  );
  assert.equal(draft.json.tournament.status, 'draft');
});

test('a Tournament with a ranked Pool answers its two standings, by the id its page gives', () => {
  const path = '/api/v1/events/test-event/tournaments/dagger-ranked/standings';
  const { tournament, pools } = answerFor('GET', path, undefined).json;
  const read = (what) =>
    answerFor('GET', `/api/v1/tournaments/${tournament.id}/${what}`, undefined);
  const names = ['Ada Lovelace', 'Mary Somerville', 'Grace Hopper', 'Emmy Noether'];
  const overall = read('pool-standings?mode=overall').json;
  assert.deepEqual(
    overall.rows.map((row) => row.displayName),
    names,
  );
  const [byPool] = read('pool-standings?mode=by-pool').json.pools;
  assert.equal(byPool.poolId, pools[0].id);
  assert.deepEqual(byPool.rows, overall.rows);
  assert.equal(read('final-ranking'), null);
  assert.equal(
    answerFor('GET', '/api/v1/tournaments/t-1/pool-standings?mode=overall', undefined),
    null,
  );
});

test('a Tournament with a bracket answers its four cards, empty or with its semi-finals', () => {
  const cards = (slug) =>
    answerFor(
      'GET',
      `/api/v1/events/test-event/tournaments/${slug}/standings`,
      undefined,
    ).json.bracketSlots.map((slot) => [slot.id, slot.redFighterName, slot.blueFighterName]);
  assert.deepEqual(cards('epee-semis'), [
    ['sf1', 'Ada Lovelace', 'Mary Somerville'],
    ['sf2', 'Grace Hopper', 'Emmy Noether'],
    ['final', null, null],
    ['bronze', null, null],
  ]);
  assert.deepEqual(
    cards('epee-empty').map((card) => card.slice(1)),
    Array(4).fill([null, null]),
  );
  assert.deepEqual(cards('dagger-ranked'), []);
});

test('a Tournament the stub does not know gets no answer', () => {
  const unknown = '/api/v1/events/test-event/tournaments/no-such/standings';
  assert.equal(answerFor('GET', unknown, undefined), null);
  assert.equal(
    answerFor('GET', '/api/v1/events/test-event/tournaments/longsword-open/other', undefined),
    null,
  );
});

test("a team Tournament answers its teams and a team's page; other teams get no answer", () => {
  const TEAMS = '/api/v1/events/test-event/tournaments/team-open/teams';
  assert.deepEqual(
    answerFor('GET', TEAMS, undefined).json.map((team) => team.name),
    ['Lyon', 'Paris'],
  );
  const page = answerFor('GET', `${TEAMS}/lyon`, undefined).json;
  assert.equal(page.team.name, 'Lyon');
  assert.equal(page.tournament.name, 'Team Open');
  assert.equal(page.scorers.fromCards, 1);
  // Lyon's bouts have ids of their own: `bout-1` and `bout-2` are other bouts of the stub.
  assert.deepEqual(
    page.bouts.map((bout) => bout.matchId),
    ['team-bout-1', 'team-bout-2'],
  );
  assert.equal(answerFor('GET', '/api/v1/matches/team-bout-1', undefined), null);
  assert.equal(answerFor('GET', `${TEAMS}/nice`, undefined), null);
  assert.equal(
    answerFor('GET', '/api/v1/events/test-event/tournaments/no-such/teams', undefined),
    null,
  );
  // The Event's gate first: a draft Event refuses a read with no login.
  const draft = '/api/v1/events/draft-event/tournaments/team-open/teams/lyon';
  assert.equal(answerFor('GET', draft, undefined).status, 404);
});

test('a league answers its row by its slug, and its standings by its id', () => {
  const league = answerFor('GET', '/api/v1/leagues/lyon-cup', undefined).json;
  assert.equal(league.name, 'Coupe de Lyon');
  const { rows } = answerFor('GET', `/api/v1/leagues/${league.id}/standings`, undefined).json;
  // One fighter with a public page, one whose page the public may not open.
  assert.deepEqual(
    rows.map((row) => [row.global_persons.display_name, row.fighterSlug]),
    [
      ['Léa Martin', 'lea-martin'],
      ['Paul Hidden', null],
    ],
  );
  assert.equal(answerFor('GET', '/api/v1/leagues/lg-1/club-standings', undefined), null);
});

test('the fighter directory has one line, whose page opens', () => {
  const { items } = answerFor('GET', '/api/v1/fighters/public?limit=24&offset=0', undefined).json;
  assert.deepEqual(
    items.map(({ slug }) => [slug, answerFor('GET', `/api/v1/fighters/${slug}`, undefined).status]),
    [['lea-martin', 200]],
  );
});

test('a fighter answers a profile with two recent bouts, one with no Event address', () => {
  const fighter = answerFor('GET', '/api/v1/fighters/lea-martin', undefined).json;
  assert.equal(fighter.displayName, 'Léa Martin');
  assert.deepEqual(
    fighter.recentMatches.map((bout) => [bout.id, bout.eventSlug, bout.status]),
    [
      ['bout-1', 'test-event', 'completed'],
      ['bout-2', null, 'completed'],
    ],
  );
  assert.equal(answerFor('GET', '/api/v1/fighters/lea-martin/career', undefined), null);
  assert.equal(answerFor('GET', '/api/v1/fighters/nobody', undefined), null);
});

test("a public Event's lists answer anybody", () => {
  const tournaments = answerFor('GET', '/api/v1/events/ev-test/tournaments', undefined);
  assert.equal(tournaments.json[0].name, 'Longsword Open');
  // A running Event has a bout in play on its piste; an Event not yet running, a bout to come.
  const [live] = answerFor('GET', '/api/v1/events/test-event/live-state', undefined).json.lices;
  assert.equal(live.runningMatch.status, 'running');
  assert.equal(live.nextMatch, null);
  const [quiet] = answerFor('GET', '/api/v1/events/quiet-event/live-state', undefined).json.lices;
  assert.equal(quiet.runningMatch, null);
  assert.equal(quiet.nextMatch.status, 'scheduled');
  assert.equal(
    answerFor('GET', '/api/v1/events/test-event/participants?x=1', undefined).status,
    200,
  );
});

test('the bout that is not there answers 404 on each of its reads', () => {
  const reads = ['summary', 'exchanges', 'penalties', 'protests', 'lineups', 'head-to-head'];
  for (const path of ['', ...reads.map((read) => `/${read}`)]) {
    assert.equal(answerFor('GET', `/api/v1/matches/no-such-bout${path}`, undefined).status, 404);
  }
});

test('a bout lists the bouts of its two fighters, and only bouts the stub can open', () => {
  const read = (id) => answerFor('GET', `/api/v1/matches/${id}/head-to-head`, undefined).json;
  const { shown, lines } = read('bout-1');
  assert.equal(shown, true);
  for (const { matchId } of lines) {
    assert.equal(answerFor('GET', `/api/v1/matches/${matchId}`, undefined).status, 200, matchId);
  }
  assert.deepEqual(read('bout-nameless'), { shown: false });
});

test('a bout answers its row, its two names, and four empty lists', () => {
  assert.equal(answerFor('GET', '/api/v1/matches/bout-1', undefined).json.status, 'completed');
  const summary = answerFor('GET', '/api/v1/matches/bout-1/summary', undefined).json;
  assert.deepEqual([summary.redName, summary.blueName], ['Jean Dupont', 'Paul Martin']);
  assert.deepEqual(answerFor('GET', '/api/v1/matches/bout-1/exchanges', undefined).json, []);
  assert.deepEqual(answerFor('GET', '/api/v1/matches/bout-1/penalties', undefined).json, []);
  assert.deepEqual(answerFor('GET', '/api/v1/matches/bout-1/protests', undefined).json, []);
  assert.deepEqual(answerFor('GET', '/api/v1/matches/bout-1/lineups', undefined).json, []);
  assert.equal(
    answerFor('GET', '/api/v1/matches/bout-nameless/summary', undefined).json.redName,
    '',
  );
  assert.equal(
    answerFor('GET', '/api/v1/matches/bout-1', undefined).json.hiddenFromPublic,
    undefined,
  );
  assert.equal(
    answerFor('GET', '/api/v1/matches/bout-hidden', undefined).json.hiddenFromPublic,
    true,
  );
  const inPlay = answerFor('GET', '/api/v1/matches/bout-in-play', undefined).json;
  assert.deepEqual([inPlay.status, inPlay.red_score, inPlay.blue_score], ['running', 3, 2]);
  assert.equal(answerFor('GET', '/api/v1/matches/bout-1/other', undefined), null);
  assert.equal(answerFor('GET', '/api/v1/matches/bout-1/summary/x', undefined), null);
});

test('a finished bout of several rounds: the hits of each round add up to its snapshot', () => {
  const read = (path) => answerFor('GET', `/api/v1/matches/${path}`, undefined).json;
  for (const [id, rounds] of [
    ['bout-best-of-3', 3],
    ['bout-of-duels', 3],
    ['bout-of-ten-duels', 11],
  ]) {
    const bout = read(id);
    assert.equal(bout.status, 'completed');
    assert.equal(bout.rounds_json.length, rounds);
    const hits = read(`${id}/exchanges`);
    for (const { round, redScore, blueScore } of bout.rounds_json) {
      const of = (side) =>
        hits.filter((hit) => hit.round_number === round && hit.scoringSide === side).length;
      assert.deepEqual([of('red'), of('blue')], [redScore, blueScore], `${id}, round ${round}`);
    }
    const { red_score: red, blue_score: blue } = bout;
    const last = bout.rounds_json.at(-1);
    assert.deepEqual([red, blue], [last.redScore, last.blueScore]);
    const won = (side) => bout.rounds_json.filter((one) => one.winnerColor === side).length;
    assert.deepEqual([won('red'), won('blue')], [bout.red_round_wins, bout.blue_round_wins]);
  }
  assert.equal(read('bout-of-duels/team-scorers').duels.length, 3);
  assert.equal(answerFor('GET', '/api/v1/matches/bout-1/team-scorers', undefined), null);
});

test('the bout that plays again goes from 1–5 to 7–6', () => {
  const read = (path) => answerFor('GET', `/api/v1/matches/${path}`, undefined).json;
  const { red_score: red, blue_score: blue } = read('bout-comeback');
  const after = (count) =>
    ['red', 'blue'].map((side) =>
      read('bout-comeback/exchanges')
        .slice(0, count)
        .filter((hit) => hit.scoringSide === side)
        .reduce((sum, hit) => sum + hit.scoreDelta, 0),
    );
  assert.deepEqual(
    [after(4), after(10), [red, blue]],
    [
      [1, 5],
      [7, 6],
      [7, 6],
    ],
  );
});

test('a path the stub does not know has no answer', () => {
  assert.equal(answerFor('GET', '/api/v1/matches/m-1', undefined), null);
  assert.equal(answerFor('GET', '/api/v1/events/some-other-event', undefined), null);
  assert.equal(answerFor('GET', '/api/v1/events/ev-unknown/tournaments', undefined), null);
  assert.equal(answerFor('GET', '/api/v1/events/test-event/programme', undefined), null);
  assert.equal(answerFor('POST', '/api/v1/events/test-event', undefined), null);
  assert.equal(answerFor('GET', '/', undefined), null);
  // Not an Event and not a bout: a league, a fighter, the caller's own space.
  assert.equal(answerFor('GET', '/api/v1/leagues/some-league', undefined), null);
  assert.equal(answerFor('GET', '/api/v1/me', undefined), null);
});

function get(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port, path, headers }, (response) => {
      let body = '';
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => resolve({ status: response.statusCode, body }));
    });
    request.on('error', reject);
  });
}

test('over http: a known path answers JSON, an unknown path closes the socket', async () => {
  const server = await startServerApiStub(0);
  const { port } = server.address();
  try {
    const known = await get(port, '/api/v1/events/draft-event', { cookie: LOGIN });
    assert.equal(known.status, 200);
    assert.equal(JSON.parse(known.body).name, 'Tournoi de Nancy');

    await assert.rejects(get(port, '/api/v1/matches/m-1'), /socket hang up|ECONNRESET/);
  } finally {
    server.close();
  }
});
