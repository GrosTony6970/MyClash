import 'fake-indexeddb/auto';
import type { BoutTeam } from '@myclash/types/lineups';
import { beforeEach, describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { db } from '../offline/db';
import { keepBoutsAskedAt, keptBout } from '../offline/kept-bout';
import {
  boutOf,
  namedMembers,
  nextShown,
  readBout,
  withHeldMembers,
  withHeldRules,
  type BoutRow,
  type BoutSummary,
} from './bout-read';

/**
 * The members of both teams ride the bout (slice 2b, call 3): the pad names who is on from them.
 * Lyon (Anna, Ben, Reserve Chloé) fights Paris (nobody named).
 */
const LYON: BoutTeam = {
  size: 2,
  members: [
    { teamSlotId: 'slot-anna', position: 1, name: 'Anna' },
    { teamSlotId: 'slot-ben', position: 2, name: 'Ben' },
    { teamSlotId: 'slot-chloe', position: null, name: 'Chloé' },
  ],
};
const PARIS: BoutTeam = { size: 2, members: [] };

const ROW = {
  id: 'bout-1',
  match_number_label: 'M3',
  status: 'running',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
  red_score: 3,
  blue_score: 2,
  winner_registration_id: null,
  winner_team_id: null,
  locked_at: null,
  lice_id: 'lice-1',
  end_reason: null,
  current_round: 1,
  red_round_wins: 0,
  blue_round_wins: 0,
  rounds_json: null,
  awaiting_round_advance: false,
  rules: {
    id: 'copy-a',
    matchFormat: { pointCap: 5 },
    afterblowMode: 'deductive',
    buttons: { clean: [1], afterblow: [1] },
    cardRulesetId: null,
  },
} as unknown as BoutRow;
const SUMMARY = {
  roundCode: 'LSW-P1-M3',
  redName: 'Lyon',
  blueName: 'Paris',
  weapon: 'longsword',
  tournamentId: 'tournament-1',
  phaseType: 'pool',
  redTeam: LYON,
  blueTeam: PARIS,
} as BoutSummary;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** The bout read, with the summary answering `summary`. */
async function readWith(summary: Response, row: unknown = ROW): Promise<MatchInfo> {
  const fetchFn = ((url: string) =>
    Promise.resolve(url.endsWith('/summary') ? summary : json(row))) as typeof fetch;
  const read = await readBout('https://api.test', 'bout-1', fetchFn);
  if (read.kind !== 'bout') throw new Error(`no bout: ${read.kind}`);
  return read.match;
}

const SUMMARY_503 = () => json({ detail: 'Service Unavailable' }, 503);

beforeEach(async () => {
  await db.reads.clear();
});

describe('boutOf', () => {
  it('maps both teams’ members from the summary', async () => {
    const match = await readWith(json(SUMMARY));
    expect(match.redTeam).toEqual(LYON);
    expect(match.blueTeam).toEqual(PARIS);
    expect(namedMembers(match.redTeam).map((m) => m.name)).toEqual(['Anna', 'Ben', 'Chloé']);
    expect(namedMembers(match.blueTeam)).toEqual([]);
  });

  it('says a side is no team when the summary says so', () => {
    const match = boutOf(ROW, { ...SUMMARY, redTeam: null, blueTeam: 'unknown' });
    expect(match.redTeam).toBeNull();
    expect(match.blueTeam).toBe('unknown');
  });

  // The summary did not land: a failed read, not "no team".
  it('says a team side is not known when the summary failed, and a side with no team is none', () => {
    expect(boutOf(ROW, null)).toMatchObject({ redTeam: 'unknown', blueTeam: 'unknown' });
    const individual = { ...ROW, red_team_id: null, blue_team_id: null } as BoutRow;
    expect(boutOf(individual, null)).toMatchObject({ redTeam: null, blueTeam: null });
  });
});

describe('the members on a failed read (refresh 4)', () => {
  const held = (over: Partial<MatchInfo> = {}): MatchInfo => ({
    ...boutOf(ROW, SUMMARY),
    ...over,
  });

  it('keeps the members the screen held when the summary answers 503', async () => {
    const answer = await readWith(SUMMARY_503());
    const now = { match: held(), readAt: null, rulesChanged: false };

    const shown = nextShown(now, answer, undefined);

    expect(shown.match.redTeam).toEqual(LYON);
    expect(shown.match.blueTeam).toEqual(PARIS);
  });

  it('keeps the members the kept copy held when the summary answers 503', async () => {
    await keepBoutsAskedAt([held()], 1, new Map());

    await keepBoutsAskedAt([await readWith(SUMMARY_503())], 2, new Map());

    const kept = await keptBout('bout-1');
    expect(kept?.readAt).toBe(2);
    expect(kept?.match.redTeam).toEqual(LYON);
  });

  // `withHeldRules` returns at once when the held copy has no rules: the members are kept first.
  it('keeps them from a held copy that has no rules', async () => {
    const noRules = held({ rules: undefined });
    const answer = await readWith(SUMMARY_503());

    expect(withHeldRules(answer, noRules, undefined).redTeam).toEqual(LYON);
    expect(nextShown(null, answer, undefined, noRules).match.redTeam).toEqual(LYON);
  });

  it('keeps no members of another team: a re-fill moved Lyon out', () => {
    const answer = boutOf({ ...ROW, red_team_id: 'team-nice' } as BoutRow, null);

    const shown = withHeldMembers(answer, held());

    expect(shown.redTeam).toBe('unknown');
    expect(namedMembers(shown.redTeam)).toEqual([]);
  });

  it('keeps no members when the answer says the side is no team', () => {
    const answer = boutOf(ROW, { ...SUMMARY, redTeam: null });
    expect(withHeldMembers(answer, held()).redTeam).toBeNull();
  });

  it('keeps no members of another bout', () => {
    const answer = boutOf(ROW, null);
    expect(withHeldMembers(answer, held({ id: 'bout-2' })).redTeam).toBe('unknown');
  });

  // The T2 fix round: a bout opened online (the screen holds none of it) whose answer could not
  // read Lyon's roster takes the members the tablet kept, as the page hands them (`copy`).
  it('names the kept members on a first open whose answer could not read them, not its rules', async () => {
    const otherCopy = { ...boutOf(ROW, SUMMARY).rules!, id: 'copy-b' };
    await keepBoutsAskedAt([held({ rules: otherCopy })], 1, new Map());
    const copy = (await keptBout('bout-1'))?.match ?? null;
    const answer = boutOf(ROW, { ...SUMMARY, redTeam: 'unknown' });

    const shown = nextShown(null, answer, undefined, null, copy);

    expect(namedMembers(shown.match.redTeam).map((m) => m.name)).toEqual(['Anna', 'Ben', 'Chloé']);
    expect(shown.match.rules?.id).toBe('copy-a');
    expect(shown.rulesChanged).toBe(false);
  });

  it('takes no member of the copy when that side is another team', async () => {
    await keepBoutsAskedAt([held({ redTeamId: 'team-nice' })], 1, new Map());
    const copy = (await keptBout('bout-1'))?.match ?? null;
    const answer = boutOf(ROW, { ...SUMMARY, redTeam: 'unknown' });

    const shown = nextShown(null, answer, undefined, null, copy);

    expect(shown.match.redTeam).toBe('unknown');
    expect(namedMembers(shown.match.redTeam)).toEqual([]);
  });

  it('leaves a screen that holds the bout on its own members, not the copy’s', () => {
    const now = {
      match: held({ redTeam: { ...LYON, members: [] } }),
      readAt: null,
      rulesChanged: false,
    };
    const answer = boutOf(ROW, { ...SUMMARY, redTeam: 'unknown' });

    expect(nextShown(now, answer, undefined, null, held()).match.redTeam).toEqual({
      ...LYON,
      members: [],
    });
  });

  // T5: the Start asks nothing for a side whose members are not known.
  it('counts a side as no named member known when the summary failed on the first open', async () => {
    const shown = nextShown(null, await readWith(SUMMARY_503()), undefined);
    expect(shown.match.redTeam).toBe('unknown');
    expect(namedMembers(shown.match.redTeam)).toEqual([]);
    expect(namedMembers(undefined)).toEqual([]);
  });
});

describe('keepBoutsAskedAt', () => {
  it('keeps the members of the later ask', async () => {
    const later = boutOf(ROW, SUMMARY);
    const earlier = boutOf(ROW, { ...SUMMARY, redTeam: { ...LYON, members: [] } });

    await keepBoutsAskedAt([later], 2, new Map());
    await keepBoutsAskedAt([earlier], 1, new Map());

    expect((await keptBout('bout-1'))?.match.redTeam).toEqual(LYON);
  });
});
