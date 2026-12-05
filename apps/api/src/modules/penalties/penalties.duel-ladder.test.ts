import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { duelLineupsOf } from './duel-ladder-read';
import { BLACK_CARD, LEAVING, teamCardBout, written } from './penalties.team-card.fixtures';

/** A failed fetch, as postgrest-js answers it: no code. */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };

/**
 * On a series of duels a team's card count follows the Fighter inside the series (ruling 1244):
 * the key is the card's stamp, else the pair of its duel, else duel N's seat, else the duel itself
 * (slice 6 plan, call 17). A team bout that is not a duel bout counts per team (ruling 976), and a
 * team black card still loses the Match (ruling 972).
 *
 * Lyon (red) meets Paris (blue). Lyon: Anna (seat 1), Ben (seat 2), Chloé (seat 3), David (a
 * Reserve). The entry is "leaving the piste" (`LEAVING`): a yellow the first time, a red after, so
 * every card below says which count it was priced on.
 */

const DUELS = (count: number) => ({
  pool: { count, fightAll: true },
  bracket: { count, fightAll: false },
  finals: { count, fightAll: false },
});
const duelBout = (duel: number, over: Record<string, unknown> = {}) => ({
  current_round: duel,
  match_rules: {
    penalty_ruleset_id: 'cards',
    ruleset_config: { matchFormat: { teamDuels: DUELS(3) } },
  },
  red_team: { size: 3 },
  blue_team: { size: 3 },
  ...over,
});
const MEMBERS = [
  { id: 'slot-anna', team_id: 'team-red' },
  { id: 'slot-ben', team_id: 'team-red' },
  { id: 'slot-chloe', team_id: 'team-red' },
  { id: 'slot-david', team_id: 'team-red' },
];
const SEAT = { anna: 1, ben: 2, chloe: 3, david: 3 } as const;
type Member = keyof typeof SEAT;
const stampOf = (who: Member) => ({ teamSlotId: `slot-${who}`, position: SEAT[who] });

/** Lyon's pick of duel N, as the line-up door writes it. */
const pick = (who: Member, duel: number, turn = duel) => ({
  id: `lineup-${who}-${duel}`,
  match_id: 'm1',
  team_id: 'team-red',
  turn,
  position: SEAT[who],
  team_slot_id: `slot-${who}`,
  occurred_at: `2026-12-05T10:0${turn}:00.000Z`,
  voided: false,
  duel,
});
const PICKS = [pick('anna', 1), pick('ben', 2), pick('chloe', 3)];

let sequence = 0;
/** A live "leaving the piste" card of Lyon in duel N, stamped as the pad sent it. */
const card = (duel: number, stamp: { team_slot_id: string | null; position: number | null }) => ({
  id: `card-${++sequence}`,
  client_uuid: `uuid-${sequence}`,
  match_id: 'm1',
  tournament_id: 'tournament-1',
  registration_id: null,
  team_id: 'team-red',
  source: 'ruleset',
  group_number: LEAVING.group_number,
  card: 'yellow',
  voided: false,
  sequence,
  round_number: duel,
  ...stamp,
});
const by = (who: Member) => ({ team_slot_id: `slot-${who}`, position: SEAT[who] });
const NO_STAMP = { team_slot_id: null, position: null };
const seatNo = (position: number) => ({ team_slot_id: null, position });

const OFFENCE = { rulesetEntryId: LEAVING.id };
const cardWritten = (db: ReturnType<typeof teamCardBout>['db']) =>
  written(db, 'match_penalties', 'insert')[0];

describe('on a series of duels a card counts for its Fighter (ruling 1244)', () => {
  it("Ben's offence in duel 2 after Anna's in duel 1 is his first: a yellow", async () => {
    const { db, send } = teamCardBout({
      bout: duelBout(2),
      cards: [card(1, by('anna'))],
      members: MEMBERS,
      lineups: PICKS,
    });

    await send({ ...OFFENCE, stamp: stampOf('ben') });

    expect(cardWritten(db)).toMatchObject({ team_id: 'team-red', card: 'yellow', score_delta: -1 });
  });

  it("Ben's second offence in duel 2 is his second: a red, by his stamp", async () => {
    // No pick written yet (a tablet offline): only the stamps say who struck.
    const { db, send } = teamCardBout({
      bout: duelBout(2),
      cards: [card(1, by('anna')), card(2, by('ben'))],
      members: MEMBERS,
      lineups: [],
    });

    await send({ ...OFFENCE, stamp: stampOf('ben') });

    expect(cardWritten(db)).toMatchObject({
      card: 'red',
      score_delta: -2,
      team_slot_id: 'slot-ben',
    });
  });

  it("David (a Reserve) in duel 3 after Anna's and Ben's: his first", async () => {
    const { db, send } = teamCardBout({
      bout: duelBout(3),
      cards: [card(1, by('anna')), card(2, by('ben'))],
      members: MEMBERS,
      lineups: [...PICKS.slice(0, 2), pick('david', 3)],
    });

    await send({ ...OFFENCE, stamp: stampOf('david') });

    expect(cardWritten(db)).toMatchObject({ card: 'yellow', team_slot_id: 'slot-david' });
  });

  it('a card with no stamp (an old pad) counts for its duel’s pair: Ben’s next in duel 2 is a red', async () => {
    const { db, send } = teamCardBout({
      bout: duelBout(2),
      cards: [card(2, NO_STAMP)],
      members: MEMBERS,
      lineups: PICKS,
    });

    await send({ ...OFFENCE, stamp: stampOf('ben') });

    expect(cardWritten(db)).toMatchObject({ card: 'red' });
  });

  it('… and Chloé’s in duel 3 is her first', async () => {
    const { db, send } = teamCardBout({
      bout: duelBout(3),
      cards: [card(2, NO_STAMP)],
      members: MEMBERS,
      lineups: PICKS,
    });

    await send({ ...OFFENCE, stamp: stampOf('chloe') });

    expect(cardWritten(db)).toMatchObject({ card: 'yellow' });
  });

  it('reads the bout’s card rules, its duels and each side’s seats, and the picks, whole', async () => {
    const { db, send } = teamCardBout({
      bout: duelBout(2),
      cards: [],
      members: MEMBERS,
      lineups: PICKS,
    });

    await send({ ...OFFENCE, stamp: stampOf('ben') });

    // A mock ignores the projection: the copy's format and the seats are read only if asked for.
    expect(selectsFor(db.from, 'matches')[0]).toBe(
      'id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id, phase_id, locked_at, current_round, awaiting_round_advance, back_in_play_at, match_number_label, phases(type), match_rules(penalty_ruleset_id, ruleset_config), red_team:teams!matches_red_team_id_fkey(size), blue_team:teams!matches_blue_team_id_fkey(size)',
    );
    expect(selectsFor(db.from, 'match_lineups')).toEqual([
      'team_id, turn, position, team_slot_id, occurred_at, voided, duel',
    ]);
    expect(filtersFor(db.from, 'match_lineups', 'eq')).toEqual([
      ['match_id', 'm1'],
      ['voided', false],
    ]);
  });

  it('a black card on a duel bout still loses the team its Match (ruling 972)', async () => {
    const { db, completion, send } = teamCardBout({
      bout: duelBout(2),
      members: MEMBERS,
      lineups: PICKS,
    });

    await send({ ...BLACK_CARD, stamp: stampOf('ben') });

    expect(written(db, 'match_forfeits', 'insert')).toEqual([
      expect.objectContaining({
        forfeiting_team_id: 'team-red',
        winner_team_id: 'team-blue',
        reason: 'black_card_1',
      }),
    ]);
    expect(completion.onMatchCompleted).toHaveBeenCalledWith('m1');
  });
});

describe('Lille has three seats and no names: a card counts for its number', () => {
  it('a card stamped number 2 in duel 2, then one stamped 3 in duel 3: a first', async () => {
    const { db, send } = teamCardBout({
      bout: duelBout(3),
      cards: [card(2, seatNo(2))],
      lineups: [],
    });

    await send({ ...OFFENCE, stamp: { teamSlotId: null, position: 3 } });

    expect(cardWritten(db)).toMatchObject({ card: 'yellow', position: 3 });
  });

  it('a second card stamped number 2: a second', async () => {
    const { db, send } = teamCardBout({
      bout: duelBout(2),
      cards: [card(2, seatNo(2)), card(3, seatNo(3))],
      lineups: [],
    });

    await send({ ...OFFENCE, stamp: { teamSlotId: null, position: 2 } });

    expect(cardWritten(db)).toMatchObject({ card: 'red', position: 2 });
  });

  // A bracket bout of 4 duels, 2–2 after them, the extra duel: duels 4 and 5 have no number (no
  // seat 4 or 5).
  const lille = (duel: number, size = 3) =>
    duelBout(duel, {
      match_rules: {
        penalty_ruleset_id: 'cards',
        ruleset_config: { matchFormat: { teamDuels: DUELS(4) } },
      },
      match_number_label: 'SF1',
      phases: { type: 'single_elim' },
      red_team: { size },
    });

  it('in duel 4 a card with no number counts duel 4’s only, never seat 3’s', async () => {
    // Duel 3's card with no number is seat 3's: a count per team would price the next a red.
    const first = teamCardBout({ bout: lille(4), cards: [card(3, NO_STAMP)], lineups: [] });
    const second = teamCardBout({
      bout: lille(4),
      cards: [card(3, NO_STAMP), card(4, NO_STAMP)],
      lineups: [],
    });

    await first.send(OFFENCE);
    await second.send(OFFENCE);

    expect(cardWritten(first.db)).toMatchObject({ card: 'yellow' });
    expect(cardWritten(second.db)).toMatchObject({ card: 'red' });
  });

  it('a card with no number in the extra duel is a first, though duel 4 had one', async () => {
    const { db, send } = teamCardBout({ bout: lille(5), cards: [card(4, NO_STAMP)], lineups: [] });

    await send(OFFENCE);

    expect(cardWritten(db)).toMatchObject({ card: 'yellow' });
  });

  it('the pad is told each prior’s key: `duel:4`, `duel:5`, by the seats the bout reads', async () => {
    const cards = [card(2, seatNo(2)), card(4, NO_STAMP), card(5, NO_STAMP)];
    const keysOf = async (size: number) => {
      const { service } = teamCardBout({ bout: lille(5, size), cards, lineups: [] });
      const { priors } = await service.getPenaltyScopeForMatch('m1');
      return priors['team-red']?.map((prior) => prior.fighterKey);
    };

    await expect(keysOf(3)).resolves.toEqual(['seat:2', 'duel:4', 'duel:5']);
    // The seat count is the embed's `teams.size`: a team of 4 seats has a number 4.
    await expect(keysOf(4)).resolves.toEqual(['seat:2', 'seat:4', 'duel:5']);
    // The extra duel has no number whatever the seats (call 17): a team of 5 has a seat 5, and
    // its card in the extra duel is still `duel:5`, as "who scored" shows no number there.
    await expect(keysOf(5)).resolves.toEqual(['seat:2', 'seat:4', 'duel:5']);
  });
});

describe('the pad reads each prior with its key (call 18)', () => {
  it('a duel bout: every prior of a team carries its Fighter’s key', async () => {
    const { db, service } = teamCardBout({
      bout: duelBout(3),
      cards: [card(1, by('anna')), card(2, NO_STAMP), card(3, seatNo(3))],
      members: MEMBERS,
      lineups: PICKS,
    });

    const { accumulationScope, priors } = await service.getPenaltyScopeForMatch('m1');

    expect(accumulationScope).toBe('match');
    expect(priors['team-red']).toEqual([
      expect.objectContaining({ sideId: 'team-red', fighterKey: 'slot:slot-anna' }),
      expect.objectContaining({ sideId: 'team-red', fighterKey: 'slot:slot-ben' }),
      expect.objectContaining({ sideId: 'team-red', fighterKey: 'seat:3' }),
    ]);
    expect(priors['team-blue']).toEqual([]);
    // Both teams are keyed from one read of the bout's line-ups, not one read per team.
    expect(selectsFor(db.from, 'match_lineups')).toEqual([
      'team_id, turn, position, team_slot_id, occurred_at, voided, duel',
    ]);
  });
});

describe('the read of the picks', () => {
  it('a blip is a fault in our words, never "nobody fights" (1148)', async () => {
    quietFailedCalls();
    const db = mockSupabase({ match_lineups: { data: null, error: FETCH_FAILED } });

    await expect(duelLineupsOf(db as never, 'm1')).rejects.toEqual(
      new OwnWordsError('the read of match_lineups: no code'),
    );
  });
});

describe('a relay team bout still counts per team (ruling 976)', () => {
  it('Anna’s then Ben’s: a second, and no line-up is read', async () => {
    // No `lineups` seeded: a read of them would throw.
    const { db, send } = teamCardBout({
      cards: [card(1, by('anna'))],
      members: MEMBERS,
    });

    await send({ ...OFFENCE, stamp: stampOf('ben') });

    expect(cardWritten(db)).toMatchObject({ card: 'red' });
    expect(queriedTables(db.from)).not.toContain('match_lineups');
  });

  it('the pad’s priors carry no key', async () => {
    const { service } = teamCardBout({ cards: [card(1, by('anna'))], members: MEMBERS });

    const { priors } = await service.getPenaltyScopeForMatch('m1');

    // Strict: a `fighterKey` key, even undefined, is a key the pad would read.
    expect(priors['team-red']).toStrictEqual([
      { sideId: 'team-red', groupNumber: 4, card: 'yellow', source: 'ruleset', voided: false },
    ]);
  });
});
