import { describe, expect, it, vi } from 'vitest';
import { offlineResponse } from '../offline/failure-kind';
import type { MatchInfo } from '../components/MatchView';
import { nextShown, readBout, withHeldMembers, withHeldRules, type ShownBout } from './bout-read';

const ROW = {
  id: 'bout-1',
  match_number_label: 'M3',
  status: 'running',
  red_registration_id: 'red-1',
  blue_registration_id: 'blue-1',
  red_score: 3,
  blue_score: 2,
  winner_registration_id: null,
  locked_at: null,
  lice_id: 'lice-1',
  end_reason: null,
  current_round: 2,
  red_round_wins: 1,
  blue_round_wins: 0,
  rounds_json: [{ round: 1 }],
  awaiting_round_advance: true,
  decision_edition: '2026-04',
  rules: {
    matchFormat: { pointCap: 5 },
    afterblowMode: 'deductive',
    buttons: { clean: [3, 1], afterblow: [1] },
    cardRulesetId: 'cards-a',
  },
};
const SUMMARY = {
  roundCode: 'LSW-P1-M3',
  redName: 'Ana Red',
  blueName: 'Bo Blue',
  redClub: 'Club A',
  weapon: 'longsword',
  tournamentId: 'tournament-1',
  tournamentName: 'Longsword Open',
  poolName: 'Pool 1',
  liceName: 'Piste 2',
  phaseType: 'pool',
  bestOf: 3,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Answers the bout's row, its summary and a live staff session; writes down what was asked. */
function answering(row: () => Response | Promise<Response>, summary = () => json(SUMMARY)) {
  const asked: Array<{ url: string; credentials: unknown }> = [];
  const fetchFn = ((url: string, init?: RequestInit) => {
    asked.push({ url, credentials: init?.credentials });
    if (url.endsWith('/staff-auth/me')) return Promise.resolve(json({ type: 'staff' }));
    return Promise.resolve(url.endsWith('/summary') ? summary() : row());
  }) as typeof fetch;
  return { asked, fetchFn };
}
vi.stubGlobal('fetch', async () => json({ type: 'anonymous' })); // `/me`: no login to renew

describe('readBout', () => {
  it('asks the row and the summary of that bout, with the session', async () => {
    const { asked, fetchFn } = answering(() => json(ROW));

    await readBout('https://api.test', 'bout-1', fetchFn);

    expect(asked).toEqual([
      { url: 'https://api.test/api/v1/matches/bout-1', credentials: 'include' },
      { url: 'https://api.test/api/v1/matches/bout-1/summary', credentials: 'include' },
    ]);
  });

  it('builds the bout from the row and the summary', async () => {
    const { fetchFn } = answering(() => json(ROW));

    const read = await readBout('https://api.test', 'bout-1', fetchFn);

    expect(read).toEqual({
      kind: 'bout',
      labelled: true,
      match: {
        id: 'bout-1',
        matchNumberLabel: 'M3',
        roundCode: 'LSW-P1-M3',
        status: 'running',
        redRegistrationId: 'red-1',
        blueRegistrationId: 'blue-1',
        redScore: 3,
        blueScore: 2,
        winnerRegistrationId: null,
        winnerTeamId: null,
        redFighterName: 'Ana Red',
        blueFighterName: 'Bo Blue',
        redClub: 'Club A',
        blueClub: null,
        // A Fighter's side has no colour chip.
        redColour: null,
        blueColour: null,
        weapon: 'longsword',
        tournamentId: 'tournament-1',
        tournamentName: 'Longsword Open',
        poolName: 'Pool 1',
        roundToken: null,
        liceName: 'Piste 2',
        phaseType: 'pool',
        lockedAt: null,
        liceId: 'lice-1',
        endReason: null,
        bestOf: 3,
        currentRound: 2,
        redRoundWins: 1,
        blueRoundWins: 0,
        roundsJson: [{ round: 1 }],
        awaitingRoundAdvance: true,
        eventOver: false,
        // The end decision of the bout's own version, as the server sent it.
        decisionEdition: '2026-04',
        // The bout's own rules (ruling K), as the server sent them.
        rules: ROW.rules,
        // A summary with no switch (a server before slice 5) says it is off (Call 24).
        blindLineUp: false,
        // With no list it says none (slice 7c, Call 66), and that clears a list held (the Armoury).
        seatWeapons: [],
        matchWeapons: null,
        presentable: false,
        presentationStep: null,
      },
    });
  });

  // Lyon Blades beat Paris Rapiers: the row names the teams, and the team that won.
  it('reads a team bout’s sides and its winner team', async () => {
    const team = {
      ...ROW,
      red_registration_id: null,
      blue_registration_id: null,
      red_team_id: 'team-lyon',
      blue_team_id: 'team-paris',
      winner_team_id: 'team-lyon',
    };
    const summary = { ...SUMMARY, redColour: 'green', blueColour: 'purple' };
    const { fetchFn } = answering(
      () => json(team),
      () => json(summary),
    );

    const read = await readBout('https://api.test', 'bout-1', fetchFn);

    expect(read.kind === 'bout' && read.match).toMatchObject({
      redRegistrationId: null,
      redTeamId: 'team-lyon',
      blueTeamId: 'team-paris',
      winnerRegistrationId: null,
      winnerTeamId: 'team-lyon',
      // Each team's colour chip, from the summary (call 6).
      redColour: 'green',
      blueColour: 'purple',
    });
  });

  it('opens the bout with blank names when the summary is refused', async () => {
    const { fetchFn } = answering(
      () => json({ ...ROW, red_score: null, current_round: null }),
      () => json({ detail: 'no such slot' }, 404),
    );

    const read = await readBout('https://api.test', 'bout-1', fetchFn);

    expect(read.kind).toBe('bout');
    if (read.kind !== 'bout') return;
    // Said, so the page does not keep a bout with no names over a copy that has them.
    expect(read.labelled).toBe(false);
    expect(read.match).toMatchObject({
      redFighterName: '',
      blueFighterName: '',
      redScore: 0,
      bestOf: 1,
      currentRound: 1,
      phaseType: null,
      // With no summary the tablet does not know the Event is over: the server still says no.
      eventOver: false,
    });
    expect(read.match.tournamentId).toBeUndefined();
  });

  it('copies eventOver from the summary: the protest button goes off on an Event that is over', async () => {
    const { fetchFn } = answering(
      () => json(ROW),
      () => json({ ...SUMMARY, eventOver: true }),
    );

    const read = await readBout('https://api.test', 'bout-1', fetchFn);
    expect(read.kind === 'bout' && read.match.eventOver).toBe(true);
  });

  it('says the bout is gone when the server answers that it is', async () => {
    const { fetchFn } = answering(() => json({ detail: 'Not found' }, 404));

    expect(await readBout('https://api.test', 'bout-1', fetchFn)).toEqual({ kind: 'gone' });
  });

  it.each([500, 502, 504, 429, 401, 403])(
    'takes a %i for a fault of the server: neither "gone" nor "no network"',
    async (status) => {
      const { fetchFn } = answering(() => json({ detail: 'boom' }, status));

      expect(await readBout('https://api.test', 'bout-1', fetchFn)).toEqual({ kind: 'failed' });
    },
  );

  it('says "unreachable" for the answer the service worker gives a dead network', async () => {
    const { fetchFn } = answering(() => offlineResponse());

    expect(await readBout('https://api.test', 'bout-1', fetchFn)).toEqual({ kind: 'unreachable' });
  });

  it('says "unreachable" when nothing answers at all', async () => {
    const { fetchFn } = answering(() => Promise.reject(new TypeError('Failed to fetch')));

    expect(await readBout('https://api.test', 'bout-1', fetchFn)).toEqual({ kind: 'unreachable' });
  });

  it('says "unreachable" for an answer it cannot read: a hall’s sign-in page', async () => {
    const { fetchFn } = answering(() => new Response('<html>Sign in to the wifi</html>'));

    expect(await readBout('https://api.test', 'bout-1', fetchFn)).toEqual({ kind: 'unreachable' });
  });
});

/**
 * The Tournament's "Blind line-up" switch rides on the summary (slice 5, Call 24), and so does the
 * bout's declared pair, carried to the tablet's keep only (Call 25).
 */
describe('the blind line-up switch and the declared pair', () => {
  const readWith = async (summary: () => Response) => {
    const read = await readBout(
      'https://api.test',
      'bout-1',
      answering(() => json(ROW), summary).fetchFn,
    );
    if (read.kind !== 'bout') throw new Error('no bout');
    return read.match;
  };
  const PAIR = { clientUuid: 'pair-1', recordedAt: '2026-12-01T10:00:00.000Z', teams: [] };

  it('is on when the summary says so, and the pair is carried', async () => {
    const match = await readWith(() => json({ ...SUMMARY, blindLineUp: true, orders: PAIR }));

    expect(match.blindLineUp).toBe(true);
    expect(match.orders).toEqual(PAIR);
  });

  it('is off for a summary of a server before slice 5 (no key), which carries no pair', async () => {
    const match = await readWith(() => json(SUMMARY));

    expect(match.blindLineUp).toBe(false);
    expect(match.orders).toBeUndefined();
  });

  it('is not known when the summary failed', async () => {
    const match = await readWith(() => json({ detail: 'fault' }, 500));

    expect(match.blindLineUp).toBeUndefined();
  });

  // The summary fails mid-session: the bout read before it said "on"; the Start still asks blind.
  it('a held `true` stays across an answer with no summary, and a later `false` wins', async () => {
    const held = await readWith(() => json({ ...SUMMARY, blindLineUp: true }));
    const failed = await readWith(() => json({ detail: 'fault' }, 500));
    const off = await readWith(() => json({ ...SUMMARY, blindLineUp: false }));

    expect(withHeldMembers(failed, held).blindLineUp).toBe(true);
    expect(
      nextShown({ match: held, readAt: null, rulesChanged: false }, failed, undefined).match,
    ).toMatchObject({ blindLineUp: true });
    expect(withHeldMembers(off, held).blindLineUp).toBe(false);
    expect(withHeldMembers(failed, { ...held, id: 'bout-2' }).blindLineUp).toBeUndefined();
  });
});

describe('withHeldRules', () => {
  const bout = (over: Partial<MatchInfo> = {}) =>
    ({ id: 'bout-1', redScore: 3, ...over }) as MatchInfo;
  const RULES = ROW.rules as unknown as MatchInfo['rules'];

  // A passing fault of the server mid-bout must not switch +3 buttons to the Tournament's +2.
  it('keeps the rules held for the bout when the new answer carries none', () => {
    expect(withHeldRules(bout({ redScore: 4 }), bout({ rules: RULES }), undefined)).toEqual(
      bout({ redScore: 4, rules: RULES }),
    );
  });

  it('takes the new answer’s rules: a scheduled bout’s new copy', () => {
    const newer = { ...RULES!, cardRulesetId: 'cards-b' };
    expect(withHeldRules(bout({ rules: newer }), bout({ rules: RULES }), undefined).rules).toBe(
      newer,
    );
  });

  it('never takes the rules of another bout, nor rules held by none', () => {
    expect(
      withHeldRules(bout(), bout({ id: 'bout-2', rules: RULES }), undefined).rules,
    ).toBeUndefined();
    expect(withHeldRules(bout(), null, undefined).rules).toBeUndefined();
  });
});

/**
 * The reconnect race (ruling "Offline rules"; the copy plan: a bout keeps the rules it started
 * under). The tablet started bout 1 on copy A with no network; the desk moved the Tournament, and
 * the server, which has not taken the Start, has the bout `scheduled` on copy B. The network comes
 * back and the read lands BEFORE the queued Start.
 */
describe('a Start the server has not taken', () => {
  const A = { ...(ROW.rules as object), id: 'copy-a' } as MatchInfo['rules'];
  const B = {
    ...(ROW.rules as object),
    id: 'copy-b',
    buttons: { clean: [2] },
  } as unknown as MatchInfo['rules'];
  const onA = {
    id: 'bout-1',
    status: 'running',
    rules: A,
    decisionEdition: '2026-04',
  } as MatchInfo;
  const onB = (status: string) =>
    ({
      id: 'bout-1',
      status,
      rules: B,
      decisionEdition: '2026-10',
    }) as MatchInfo;
  const shown = (match: MatchInfo, rulesChanged = false): ShownBout => ({
    match,
    readAt: null,
    rulesChanged,
  });

  it('a `scheduled` answer while it waits keeps the rules and their edition', () => {
    expect(withHeldRules(onB('scheduled'), onA, 'copy-a')).toMatchObject({
      status: 'scheduled',
      rules: A,
      decisionEdition: '2026-04',
    });
  });

  it('the same answer with no Start waiting takes the new copy, and says so', () => {
    const next = nextShown(shown(onA), onB('scheduled'), undefined);
    expect(next.match.rules).toBe(B);
    expect(next.rulesChanged).toBe(true);
  });

  it('holds back with no notice, then the answer after the Start decides', () => {
    const held = nextShown(shown(onA), onB('scheduled'), 'copy-a');
    expect(held).toMatchObject({ match: { rules: A }, rulesChanged: false });

    // The Start kept A (pressed with no network): no notice.
    expect(nextShown(held, { ...onA, status: 'running' }, undefined).rulesChanged).toBe(false);
    // The Start took B (an online Start): the buttons follow, and the referee is told.
    const moved = nextShown(held, onB('running'), 'copy-a');
    expect(moved.match.rules).toBe(B);
    expect(moved.rulesChanged).toBe(true);
  });

  // A Start that names no copy, or met a network (it is not waiting to keep one), or names
  // another copy than the one held (a kept copy refreshed meanwhile): it holds nothing back.
  it('holds back only the copy the waiting Start names', () => {
    expect(withHeldRules(onB('scheduled'), onA, undefined).rules).toBe(B);
    expect(withHeldRules(onB('scheduled'), onA, 'copy-z').rules).toBe(B);
    const noId = { ...onA, rules: { ...A!, id: undefined } } as MatchInfo;
    expect(withHeldRules(onB('scheduled'), noId, undefined).rules).toBe(B);
  });

  it('a running answer is never held back', () => {
    expect(withHeldRules(onB('running'), onA, 'copy-a').rules).toBe(B);
  });

  it('the notice stays for its bout, and another bout starts without it', () => {
    const changed = nextShown(shown(onA), onB('running'), undefined);
    expect(nextShown(changed, onB('running'), undefined).rulesChanged).toBe(true);
    expect(nextShown(changed, { ...onB('running'), id: 'bout-2' }, undefined).rulesChanged).toBe(
      false,
    );
  });

  it('no notice for the first rules of a bout, nor for rules kept with no id', () => {
    const noRules = { ...onA, rules: undefined } as MatchInfo;
    expect(nextShown(shown(noRules), onB('running'), undefined).rulesChanged).toBe(false);
    const noId = { ...onA, rules: { ...A!, id: undefined } } as MatchInfo;
    expect(nextShown(shown(noId), onB('running'), undefined).rulesChanged).toBe(false);
    expect(nextShown(null, onB('running'), undefined).rulesChanged).toBe(false);
  });

  // A first open online races its own Start: the screen holds nothing yet, the tablet's copy does.
  it('a screen with no bout yet holds back with the tablet’s copy', () => {
    const opened = nextShown(null, onB('scheduled'), 'copy-a', onA);
    expect(opened).toMatchObject({ match: { rules: A }, rulesChanged: false });
  });
});
