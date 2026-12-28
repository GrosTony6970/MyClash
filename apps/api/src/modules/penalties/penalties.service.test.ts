import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { FFAMHE_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { PenaltiesService } from './penalties.service';
import { cardsPutOut, fighterStatusDouble } from '../matches/fighter-status.fixtures';

/**
 * A Tournament's card rules, which every black card reads (none is an error): a black card ends
 * the bout, and a 2nd one asks the "second black card" review (ruling 86).
 */
const HOUSE_CARD_RULES = {
  maybeSingle: {
    id: 'pr-house',
    black_card_points: 0,
    first_black_card_forfeit: 'match',
    second_black_card_forfeit: 'match',
    forfeit_rules: FFAMHE_FORFEIT_RULES,
  },
};

describe('PenaltiesService', () => {
  it('returns an existing penalty when clientUuid was already recorded', async () => {
    const existing = { id: 'penalty-1', client_uuid: 'client-1', match_id: 'match-1' };
    const supabase = fakeSupabase({
      match_penalties: { maybeSingle: existing },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await expect(
      service.createPenalty(
        'match-1',
        {
          clientUuid: 'client-1',
          sequence: 1,
          registrationId: 'reg-red',
          directCard: 'red',
          reason: 'direct referee decision',
          occurredAt: '2026-05-05T10:00:00.000Z',
        },
        { userId: 'scorekeeper-1' },
      ),
    ).resolves.toBe(existing);
  });

  // A `client_uuid` is unique across every bout. A card saved for match-2, sent again to
  // match-1, is not match-1's: answering it "saved" handed back match-2's card and repeated its
  // disqualification for a caller of match-1.
  const OTHER_BOUTS_CARD = {
    id: 'penalty-9',
    client_uuid: 'client-1',
    match_id: 'match-2',
    card: 'black',
    causes_match_forfeit: true,
    voided: false,
  };
  const BLACK_AGAIN = {
    clientUuid: 'client-1',
    sequence: 1,
    registrationId: 'reg-red',
    directCard: 'black' as const,
    reason: 'direct referee decision',
    occurredAt: '2026-05-05T10:00:00.000Z',
  };
  /** Two sends of one card at once: the second meets the first's row (PostgREST's shape). */
  const UUID_TAKEN = {
    code: '23505',
    message: 'duplicate key value violates unique constraint "match_penalties_client_uuid_key"',
    details: '',
    hint: '',
  };
  /** A bout of match-1 ready for a card; `cards` is what the card table answers. */
  const cardDoor = (cards: TableState[string]) => {
    const supabase = fakeSupabase({
      match_penalties: cards,
      matches: {
        maybeSingle: {
          id: 'match-1',
          status: 'running',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
      match_events: { maybeSingle: null },
      penalty_rulesets: HOUSE_CARD_RULES,
    });
    const recomputeMatchScore = vi.fn();
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore, recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );
    return { service, supabase, recomputeMatchScore };
  };

  it("refuses it on the race path too, when another bout's card took the id first", async () => {
    const { service, supabase, recomputeMatchScore } = cardDoor({
      maybeSingles: [null, OTHER_BOUTS_CARD],
      insertError: UUID_TAKEN,
    });

    await expect(
      service.createPenalty('match-1', BLACK_AGAIN, { userId: 'scorekeeper-1' }),
    ).rejects.toEqual(
      new BadRequestException({
        message: 'This id is the id of another card',
        code: 'entry_id_taken',
      }),
    );
    // Refused by the race read, after the insert: not by the first read.
    expect(supabase.inserted['match_penalties']).toHaveLength(1);
    expect(recomputeMatchScore).not.toHaveBeenCalled();
  });

  // A failed race read answered the insert's error as a 400, terminal in the pad's queue, for a
  // card the server may hold.
  it('a failed read on the race path is an error too', async () => {
    const { service, supabase } = cardDoor({
      maybeSingles: [null, FAILED_READ],
      insertError: UUID_TAKEN,
    });

    await expect(
      service.createPenalty('match-1', BLACK_AGAIN, { userId: 'scorekeeper-1' }),
    ).rejects.toThrow('Could not read a saved card: connection reset');
    expect(supabase.inserted['match_penalties']).toHaveLength(1);
  });

  // "Could not read the saved card" is not "not saved": the refusals after the read would
  // answer a card the server holds, and the pad would file it as refused.
  it('a failed read of the saved card is an error, and nothing is written', async () => {
    const { service, supabase } = cardDoor({ readError: { message: 'connection reset' } });

    await expect(
      service.createPenalty('match-1', BLACK_AGAIN, { userId: 'scorekeeper-1' }),
    ).rejects.toThrow('Could not read a saved card: connection reset');
    expect(supabase.inserted).toEqual({});
  });

  it("refuses a card id another bout's card holds, and repeats nothing", async () => {
    const otherBoutsCard = OTHER_BOUTS_CARD;
    const supabase = fakeSupabase({
      match_penalties: { maybeSingle: otherBoutsCard },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
    });
    const recomputeMatchScore = vi.fn();
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore, recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );
    const replayAnswer = vi.spyOn(
      service as unknown as { replayAnswer: (row: unknown) => Promise<unknown> },
      'replayAnswer',
    );

    await expect(
      service.createPenalty(
        'match-1',
        {
          clientUuid: 'client-1',
          sequence: 1,
          registrationId: 'reg-red',
          directCard: 'black',
          reason: 'direct referee decision',
          occurredAt: '2026-05-05T10:00:00.000Z',
        },
        { userId: 'scorekeeper-1' },
      ),
    ).rejects.toEqual(
      new BadRequestException({
        message: 'This id is the id of another card',
        code: 'entry_id_taken',
      }),
    );
    expect(replayAnswer).not.toHaveBeenCalled();
    expect(recomputeMatchScore).not.toHaveBeenCalled();
  });

  it('records a direct red card with a -1 score delta and recomputes the match', async () => {
    const recomputeMatchScore = vi.fn().mockResolvedValue({ redScore: -1, blueScore: 0 });
    const supabase = fakeSupabase({
      match_penalties: { maybeSingle: null, insert: { id: 'penalty-1', card: 'red' } },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore, recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    const result = await service.createPenalty(
      'match-1',
      {
        clientUuid: 'client-1',
        sequence: 1,
        registrationId: 'reg-red',
        directCard: 'red',
        reason: 'direct referee decision',
        occurredAt: '2026-05-05T10:00:00.000Z',
      },
      { userId: 'scorekeeper-1' },
    );

    expect(result).toMatchObject({ id: 'penalty-1', card: 'red' });
    expect(supabase.inserted.match_penalties?.[0]).toMatchObject({
      card: 'red',
      score_delta: -1,
      causes_match_forfeit: false,
      source: 'direct',
    });
    expect(recomputeMatchScore).toHaveBeenCalledWith('match-1', undefined);
  });

  // The scoring pad sends the match-clock position with each penalty so
  // the unified timeline can render match-clock time for penalty rows
  // the same way it does for exchanges.
  it('persists clock_time_ms from dto.clockTimeMs on the inserted penalty', async () => {
    const supabase = fakeSupabase({
      match_penalties: { maybeSingle: null, insert: { id: 'penalty-1', card: 'yellow' } },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await service.createPenalty(
      'match-1',
      {
        clientUuid: 'client-clock',
        sequence: 1,
        registrationId: 'reg-red',
        directCard: 'yellow',
        reason: 'direct referee decision',
        occurredAt: '2026-05-05T10:00:00.000Z',
        clockTimeMs: 45_000,
      },
      { userId: 'scorekeeper-1' },
    );

    expect(supabase.inserted.match_penalties?.[0]).toMatchObject({ clock_time_ms: 45_000 });
  });

  /**
   * A card is stamped with the round it was given in (migration 0191), taken
   * from the match, never from the client — the same rule `createExchange`
   * follows. The pad sends no round, so a card queued offline cannot claim a
   * round the server has since moved past.
   */
  it('stamps the open round on the inserted penalty', async () => {
    const supabase = fakeSupabase({
      match_penalties: { maybeSingle: null, insert: { id: 'penalty-1', card: 'yellow' } },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          current_round: 3,
          awaiting_round_advance: false,
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await service.createPenalty(
      'match-1',
      {
        clientUuid: 'client-round',
        sequence: 1,
        registrationId: 'reg-red',
        directCard: 'yellow',
        reason: 'direct referee decision',
        occurredAt: '2026-05-05T10:00:00.000Z',
      },
      { userId: 'scorekeeper-1' },
    );

    expect(supabase.inserted.match_penalties?.[0]).toMatchObject({ round_number: 3 });
  });

  it('refuses a card while a closed round is waiting to be advanced', async () => {
    // The card would be stamped with a round whose score is already banked in
    // `rounds_json` and never re-derived, so it would count for nothing —
    // silently and permanently. Refused loudly instead, as an exchange is.
    const supabase = fakeSupabase({
      match_penalties: { maybeSingle: null, insert: { id: 'penalty-1', card: 'yellow' } },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          current_round: 2,
          awaiting_round_advance: true,
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    const refused = service.createPenalty(
      'match-1',
      {
        clientUuid: 'client-awaiting',
        sequence: 1,
        registrationId: 'reg-red',
        directCard: 'yellow',
        reason: 'direct referee decision',
        occurredAt: '2026-05-05T10:00:00.000Z',
      },
      { userId: 'scorekeeper-1' },
    );

    // A 400 with the code: a pad holds the card and says why in its own words.
    await expect(refused).rejects.toMatchObject({
      status: 400,
      response: {
        message: 'Round ended — advance to the next round before scoring',
        code: 'round_awaits_advance',
      },
    });
    expect(supabase.inserted.match_penalties ?? []).toEqual([]);
  });

  // The bout's end is its forfeit's, and the forfeit is the forfeits service's (slice B: there is
  // no other way for a card to close a bout, nor to change a status).
  it('a black card hands its bout’s forfeit to the forfeits service', async () => {
    const supabase = fakeSupabase({
      match_penalties: {
        maybeSingle: null,
        insert: { id: 'penalty-1', card: 'black' },
        select: [],
      },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: {
        maybeSingle: { id: 'tournament-1', event_id: 'event-1', penalty_ruleset_id: null },
      },
      events: {
        maybeSingle: { id: 'event-1', organization_id: 'org-1', penalty_ruleset_id: null },
      },
      penalty_rulesets: HOUSE_CARD_RULES,
    });
    const forfeits = { createForfeit: vi.fn().mockResolvedValue(undefined) };
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      forfeits as never,
      undefined,
      fighterStatusDouble(),
    );

    await service.createPenalty(
      'match-1',
      {
        clientUuid: 'client-1',
        sequence: 1,
        registrationId: 'reg-red',
        directCard: 'black',
        reason: 'dangerous action',
        occurredAt: '2026-05-05T10:00:00.000Z',
      },
      { userId: 'scorekeeper-1' },
    );

    expect(forfeits.createForfeit).toHaveBeenCalledWith(
      'match-1',
      expect.objectContaining({ forfeitingRegistrationId: 'reg-red', reason: 'black_card_1' }),
      { userId: 'scorekeeper-1' },
      undefined,
      expect.objectContaining({ cardEffect: 'match' }),
    );
    expect(supabase.updated.matches).toBeUndefined();
  });

  it('a black card refuses to forfeit with no forfeits service, rather than close the bout by itself', async () => {
    const supabase = fakeSupabase({
      match_penalties: {
        maybeSingle: null,
        insert: { id: 'penalty-1', card: 'black' },
        select: [],
      },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
      penalty_rulesets: HOUSE_CARD_RULES,
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await expect(
      service.createPenalty(
        'match-1',
        {
          clientUuid: 'client-1',
          sequence: 1,
          registrationId: 'reg-red',
          directCard: 'black',
          reason: 'dangerous action',
          occurredAt: '2026-05-05T10:00:00.000Z',
        },
        { userId: 'scorekeeper-1' },
      ),
    ).rejects.toThrow('A black card forfeit needs the MatchForfeitsService');
    expect(supabase.updated.matches).toBeUndefined();
  });

  it('creates a pending tournament review after a second black card', async () => {
    const supabase = fakeSupabase({
      match_penalties: {
        maybeSingle: null,
        insert: { id: 'penalty-2', card: 'black' },
        select: [{ id: 'penalty-1' }, { id: 'penalty-2' }],
      },
      matches: {
        maybeSingle: {
          id: 'match-2',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: {
        maybeSingle: { id: 'tournament-1', event_id: 'event-1', penalty_ruleset_id: null },
      },
      events: {
        maybeSingle: { id: 'event-1', organization_id: 'org-1', penalty_ruleset_id: null },
      },
      tournament_penalty_reviews: { maybeSingle: null },
      penalty_rulesets: HOUSE_CARD_RULES,
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      { createForfeit: vi.fn().mockResolvedValue(undefined) } as never,
      undefined,
      fighterStatusDouble(),
    );

    await service.createPenalty(
      'match-2',
      {
        clientUuid: 'client-2',
        sequence: 2,
        registrationId: 'reg-red',
        directCard: 'black',
        reason: 'second black card',
        occurredAt: '2026-05-05T10:10:00.000Z',
      },
      { userId: 'scorekeeper-1' },
    );

    expect(supabase.inserted.tournament_penalty_reviews?.[0]).toMatchObject({
      tournament_id: 'tournament-1',
      registration_id: 'reg-red',
      review_type: 'second_black_card',
      status: 'pending',
      black_card_count: 2,
    });
  });

  // A tablet sends again a card whose first send met a 500 after the card was written: the
  // server answers with the card it holds, and that answer is the only chance to write the
  // review the first send missed (ruled 2026-10-14).
  it.each([
    [{ card: 'black', voided: false }, 1],
    [{ card: 'black', voided: true }, 0],
    [{ card: 'yellow', voided: false }, 0],
  ])('brings the review up to date when %o is sent again', async (stored, reviews) => {
    const supabase = fakeSupabase({
      match_penalties: {
        maybeSingle: {
          id: 'penalty-2',
          match_id: 'match-2',
          tournament_id: 'tournament-1',
          registration_id: 'reg-red',
          ...stored,
        },
        select: [{ id: 'penalty-1' }, { id: 'penalty-2' }],
      },
      matches: {
        maybeSingle: {
          id: 'match-2',
          // Ended by its forfeit: the resend has none to write (ruling 1207).
          status: 'completed',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: null },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
      tournament_penalty_reviews: { maybeSingle: null },
      penalty_rulesets: HOUSE_CARD_RULES,
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      {} as never,
      undefined,
      fighterStatusDouble(),
    );

    const answer = await service.createPenalty(
      'match-2',
      {
        clientUuid: 'client-2',
        sequence: 2,
        registrationId: 'reg-red',
        directCard: 'black',
        reason: 'second black card',
        occurredAt: '2026-05-05T10:10:00.000Z',
      },
      { userId: 'scorekeeper-1' },
    );

    expect(answer).toMatchObject({ id: 'penalty-2' });
    expect(supabase.inserted.match_penalties).toBeUndefined();
    expect(supabase.inserted.tournament_penalty_reviews ?? []).toHaveLength(reviews);
  });

  // The penalty ruleset's per-card-point columns override the engine's hardcoded
  // score delta, so operators can tune card costs per ruleset.
  it('takes score_delta from the penalty ruleset card-point columns (red = -2)', async () => {
    const supabase = fakeSupabase({
      match_penalties: { maybeSingle: null, insert: { id: 'penalty-1', card: 'red' } },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          // The bout's copy of its rules pins the card rules that price the card.
          match_rules: { penalty_ruleset_id: 'pr-1' },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
      penalty_rulesets: {
        maybeSingle: {
          id: 'pr-1',
          accumulation_scope: 'match',
          yellow_card_points: 0,
          red_card_points: -2,
          black_card_points: 0,
          first_black_card_forfeit: 'match',
          second_black_card_forfeit: 'tournament',
          forfeit_rules: FFAMHE_FORFEIT_RULES,
        },
      },
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await service.createPenalty(
      'match-1',
      {
        clientUuid: 'client-rs-delta',
        sequence: 1,
        registrationId: 'reg-red',
        directCard: 'red',
        reason: 'direct referee decision',
        occurredAt: '2026-05-05T10:00:00.000Z',
      },
      { userId: 'scorekeeper-1' },
    );

    expect(supabase.inserted.match_penalties?.[0]).toMatchObject({
      card: 'red',
      score_delta: -2,
      source: 'direct',
    });
  });

  // First black card under a match-scope ruleset ends the match for the opponent, and the settle is
  // told that a 1st card does not put the Fighter out.
  it('first black card (match scope) ends the match, and puts nobody out', async () => {
    const supabase = fakeSupabase({
      match_penalties: {
        maybeSingle: null,
        insert: { id: 'penalty-1', card: 'black' },
        select: [{ id: 'penalty-1' }],
      },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: 'pr-1' },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: {
        maybeSingle: { id: 'tournament-1', event_id: 'event-1', penalty_ruleset_id: 'pr-1' },
      },
      events: {
        maybeSingle: { id: 'event-1', organization_id: 'org-1', penalty_ruleset_id: null },
      },
      penalty_rulesets: {
        maybeSingle: {
          id: 'pr-1',
          accumulation_scope: 'match',
          yellow_card_points: 0,
          red_card_points: -1,
          black_card_points: 0,
          first_black_card_forfeit: 'match',
          second_black_card_forfeit: 'tournament',
          forfeit_rules: FFAMHE_FORFEIT_RULES,
        },
      },
    });
    const forfeits = { createForfeit: vi.fn().mockResolvedValue(undefined) };
    const status = fighterStatusDouble();
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      forfeits as never,
      undefined,
      status,
    );

    await service.createPenalty(
      'match-1',
      {
        clientUuid: 'client-black-match',
        sequence: 1,
        registrationId: 'reg-red',
        directCard: 'black',
        reason: 'dangerous action',
        occurredAt: '2026-05-05T10:00:00.000Z',
      },
      { userId: 'scorekeeper-1' },
    );

    expect(forfeits.createForfeit.mock.calls[0]?.[4]).toMatchObject({ cardEffect: 'match' });
    expect(cardsPutOut({ status })).toEqual(
      expect.objectContaining({ firstCardOut: false, secondCardOut: true }),
    );
    expect(supabase.updated.registrations).toBeUndefined();
  });

  /** A bout whose Tournament's card rules make a first black card disqualify. */
  const DISQUALIFYING_TOURNAMENT: TableState = {
    matches: {
      maybeSingle: {
        id: 'match-1',
        red_registration_id: 'reg-red',
        blue_registration_id: 'reg-blue',
        phase_id: 'phase-1',
        match_rules: { penalty_ruleset_id: 'pr-1' },
      },
    },
    phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
    tournaments: {
      maybeSingle: { id: 'tournament-1', event_id: 'event-1', penalty_ruleset_id: 'pr-1' },
    },
    events: {
      maybeSingle: { id: 'event-1', organization_id: 'org-1', penalty_ruleset_id: null },
    },
    penalty_rulesets: {
      maybeSingle: {
        id: 'pr-1',
        accumulation_scope: 'match',
        yellow_card_points: 0,
        red_card_points: -1,
        black_card_points: 0,
        first_black_card_forfeit: 'tournament',
        second_black_card_forfeit: 'tournament',
        forfeit_rules: FFAMHE_FORFEIT_RULES,
      },
    },
  };
  const BLACK_CARD = {
    clientUuid: 'client-black-dq-fails',
    sequence: 1,
    registrationId: 'reg-red',
    directCard: 'black' as const,
    reason: 'dangerous action',
    occurredAt: '2026-05-05T10:00:00.000Z',
  };

  it('a settle that fails after a tournament-scope black card is a server error', async () => {
    const supabase = fakeSupabase({
      ...DISQUALIFYING_TOURNAMENT,
      match_penalties: {
        maybeSingle: null,
        insert: { id: 'penalty-1', card: 'black' },
        select: [{ id: 'penalty-1' }],
      },
    });
    const status = fighterStatusDouble();
    status.settle.mockRejectedValueOnce(new Error('connection reset'));
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      { createForfeit: vi.fn().mockResolvedValue(undefined) } as never,
      undefined,
      status,
    );

    const failure = await service
      .createPenalty('match-1', BLACK_CARD, { userId: 'scorekeeper-1' })
      .catch((error: unknown) => error);
    expect(failure).toEqual(new Error('connection reset'));
    expect(failure).not.toBeInstanceOf(BadRequestException);
  });

  // That first send ended in a 500 after the card was written, and the tablet sends the card
  // again by itself: the answer from the stored card is the only send left to settle.
  it('settles again when the tablet sends that black card again', async () => {
    const supabase = fakeSupabase({
      ...DISQUALIFYING_TOURNAMENT,
      // Ended by its forfeit: the resend has none to write (ruling 1207).
      matches: {
        maybeSingle: {
          ...(DISQUALIFYING_TOURNAMENT.matches?.maybeSingle as object),
          status: 'completed',
        },
      },
      match_penalties: {
        maybeSingle: {
          id: 'penalty-1',
          card: 'black',
          voided: false,
          causes_match_forfeit: true,
          match_id: 'match-1',
          tournament_id: 'tournament-1',
          registration_id: 'reg-red',
        },
        select: [{ id: 'penalty-1' }],
      },
    });
    const status = fighterStatusDouble();
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      {} as never,
      undefined,
      status,
    );

    await service.createPenalty('match-1', BLACK_CARD, { userId: 'scorekeeper-1' });

    expect(supabase.inserted.match_penalties).toBeUndefined();
    expect(cardsPutOut({ status })).toMatchObject({ firstCardOut: true });
    expect(supabase.updated.registrations).toBeUndefined();
  });

  // A ruleset-entry penalty (no directCard) derives its card from the entry's
  // sanctions ladder (first occurrence → sanctions[0]) and records ruleset metadata.
  it('records a ruleset-entry penalty with the card + metadata from the entry', async () => {
    const supabase = fakeSupabase({
      match_penalties: {
        maybeSingle: null,
        insert: { id: 'penalty-1', card: 'yellow' },
        select: [],
      },
      matches: {
        maybeSingle: {
          id: 'match-1',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
          phase_id: 'phase-1',
          match_rules: { penalty_ruleset_id: 'pr-1' },
        },
      },
      phases: { maybeSingle: { id: 'phase-1', tournament_id: 'tournament-1' } },
      tournaments: { maybeSingle: { id: 'tournament-1', event_id: 'event-1' } },
      events: { maybeSingle: { id: 'event-1', organization_id: 'org-1' } },
      penalty_rulesets: {
        maybeSingle: {
          id: 'pr-1',
          accumulation_scope: 'match',
          yellow_card_points: 0,
          red_card_points: -1,
          black_card_points: 0,
          first_black_card_forfeit: 'match',
          second_black_card_forfeit: 'tournament',
          forfeit_rules: FFAMHE_FORFEIT_RULES,
        },
      },
      penalty_ruleset_entries: {
        maybeSingle: {
          id: 'entry-1',
          group_number: 3,
          ref_number: '6',
          short_name: 'Non-combativité',
          description: 'Insufficient offensive action',
          sanctions: ['yellow', 'red', 'red', 'black'],
        },
      },
    });
    const service = new PenaltiesService(
      supabase as never,
      { recomputeMatchScore: vi.fn(), recomputeSheetAgain: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await service.createPenalty(
      'match-1',
      {
        clientUuid: 'client-entry',
        sequence: 1,
        registrationId: 'reg-red',
        rulesetEntryId: 'entry-1',
        occurredAt: '2026-05-05T10:00:00.000Z',
      },
      { userId: 'scorekeeper-1' },
    );

    expect(supabase.inserted.match_penalties?.[0]).toMatchObject({
      source: 'ruleset',
      card: 'yellow',
      ruleset_entry_id: 'entry-1',
      group_number: 3,
      ref_number: '6',
      short_name: 'Non-combativité',
      score_delta: 0,
    });
  });
});

type TableState = Record<
  string,
  {
    maybeSingle?: unknown;
    /** Answers of the table's first reads, one each, before `maybeSingle` answers the rest. */
    maybeSingles?: unknown[];
    /** A read of this table answers this error. */
    readError?: { message: string };
    single?: unknown;
    /** An insert of this table answers this error. */
    insertError?: { message: string };
    select?: unknown[];
    insert?: unknown;
    update?: unknown;
    upsert?: unknown;
    /** An awaited update of this table answers this error. */
    updateError?: { message: string };
  }
>;

describe('PenaltiesService.listRulesetCatalogForOrg', () => {
  // A thenable chain supporting `.or().order().order()` (catalog list),
  // `.select().eq().eq().maybeSingle()` (the isSuperAdmin lookup), `.in()`
  // (org-name resolution) and `.eq().is().limit().maybeSingle()` (the built-in
  // baseline the lineage lamps diff against), keyed by table.
  function catalogSupabase(byTable: Record<string, unknown[]>) {
    return {
      service: {
        from: vi.fn((table: string) => {
          const rows = byTable[table] ?? [];
          const chain: Record<string, unknown> = {};
          for (const m of ['select', 'or', 'order', 'in', 'eq', 'is', 'limit']) {
            chain[m] = vi.fn(() => chain);
          }
          // platform_roles (isSuperAdmin) reads null → not a super-admin; with
          // orgs undefined in this harness, assertUserCanManageOrg then passes.
          chain['maybeSingle'] = vi.fn(() => Promise.resolve({ data: null, error: null }));
          chain['then'] = (resolve: (value: unknown) => unknown) =>
            resolve({ data: rows, error: null });
          return chain;
        }),
      },
    };
  }

  it('returns built-in + other orgs’ public rows, attributed by org name, own excluded', async () => {
    const supabase = catalogSupabase({
      penalty_rulesets: [
        {
          id: 'builtin-1',
          code: 'ffamhe_tf_2026',
          version: '2026',
          name: 'FFAMHE TF 2026',
          description: null,
          built_in: true,
          owner_organization_id: null,
          public_visibility: false,
          accumulation_scope: 'tournament',
        },
        {
          id: 'shared-1',
          code: 'ORGX_PEN',
          version: '1.0.0',
          name: 'Org X Penalties',
          description: 'shared',
          built_in: false,
          owner_organization_id: 'org-x',
          public_visibility: true,
          accumulation_scope: 'match',
        },
      ],
      organizations: [{ id: 'org-x', name: 'Org X' }],
    });
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    const result = await service.listRulesetCatalogForOrg('org-me', 'user-1');

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: 'builtin-1',
      built_in: true,
      owner_organization_name: null,
    });
    expect(result[1]).toMatchObject({ id: 'shared-1', owner_organization_name: 'Org X' });
    const idx = supabase.service.from.mock.calls.findIndex((c) => c[0] === 'penalty_rulesets');
    const penaltyChain = supabase.service.from.mock.results[idx]?.value as {
      or: ReturnType<typeof vi.fn>;
    };
    // A public ruleset of the platform has no owner, and `neq` never matches an empty value.
    expect(penaltyChain.or).toHaveBeenCalledWith(
      'built_in.eq.true,and(public_visibility.eq.true,owner_organization_id.is.null),' +
        'and(public_visibility.eq.true,owner_organization_id.neq.org-me)',
    );
  });

  it('gives the pickers of a club its own rows and those of the platform, shared ones included', async () => {
    const supabase = catalogSupabase({ penalty_rulesets: [] });
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );
    await service.listRulesetsForOrg('org-me', 'user-1');
    const read = supabase.service.from.mock.results
      .map((result) => result.value as { or: ReturnType<typeof vi.fn> })
      .find((chain) => chain.or.mock.calls.length > 0);
    expect(read!.or).toHaveBeenCalledWith(
      'built_in.eq.true,and(public_visibility.eq.true,owner_organization_id.is.null),' +
        'owner_organization_id.eq.org-me',
    );
  });

  it('rejects an unauthenticated caller', async () => {
    const supabase = catalogSupabase({});
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );
    await expect(service.listRulesetCatalogForOrg('org-me', undefined)).rejects.toThrow();
  });
});

/** A write that answers `error` once awaited, through any number of `.eq()`. */
function failingWrite<T extends object>(api: T, error: { message: string }) {
  const awaited: T & { eq: () => unknown; then: (done: (v: unknown) => void) => void } = {
    ...api,
    eq: () => awaited,
    then: (done) => done({ data: null, error }),
  };
  return awaited;
}

/** A queued answer of `maybeSingles` that fails that one read. */
const FAILED_READ = Symbol('failed read');

/** What a `maybeSingle()` of the table answers: its error, its next queued row, else its row. */
function oneRowOf(tableState: TableState[string]) {
  if (tableState.readError) return { data: null, error: tableState.readError };
  const queued = tableState.maybeSingles;
  const data = queued?.length ? queued.shift() : (tableState.maybeSingle ?? null);
  if (data === FAILED_READ) return { data: null, error: { message: 'connection reset' } };
  return { data, error: null };
}

/** An `insert(…).select().single()` that answers this error. */
function failingInsert(error: { message: string }) {
  return { select: () => ({ single: () => Promise.resolve({ data: null, error }) }) };
}

function fakeSupabase(state: TableState) {
  const inserted: Record<string, unknown[]> = {};
  const updated: Record<string, unknown[]> = {};
  const upserted: Record<string, unknown[]> = {};

  function chain(table: string) {
    const tableState = state[table] ?? {};
    const api = {
      select: vi.fn(() => api),
      eq: vi.fn(() => api),
      lte: vi.fn(() => api),
      in: vi.fn(() => api),
      is: vi.fn(() => api),
      // `.limit()` is chained by the built-in penalty-ruleset lookup, which
      // `getMatchContext` now falls back to. Returning `api` keeps this a
      // pass-through: these cases assert on writes, not on row selection.
      limit: vi.fn(() => api),
      // Awaited for a list; `createPenalty` goes on to `.limit()` for the bout's last reset.
      order: vi.fn(() =>
        Object.assign(Promise.resolve({ data: tableState.select ?? [], error: null }), {
          limit: () => api,
        }),
      ),
      maybeSingle: vi.fn(() => Promise.resolve(oneRowOf(tableState))),
      single: vi.fn(() =>
        Promise.resolve({
          data:
            tableState.single ??
            tableState.insert ??
            tableState.update ??
            tableState.upsert ??
            null,
          error: null,
        }),
      ),
      insert: vi.fn((row: unknown) => {
        inserted[table] = [...(inserted[table] ?? []), row];
        return tableState.insertError ? failingInsert(tableState.insertError) : api;
      }),
      update: vi.fn((row: unknown) => {
        updated[table] = [...(updated[table] ?? []), row];
        return tableState.updateError ? failingWrite(api, tableState.updateError) : api;
      }),
      upsert: vi.fn((row: unknown) => {
        upserted[table] = [...(upserted[table] ?? []), row];
        return api;
      }),
    };
    return api;
  }

  return {
    inserted,
    updated,
    upserted,
    service: {
      from: vi.fn((table: string) => chain(table)),
    },
  };
}
