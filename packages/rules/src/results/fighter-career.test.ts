import { describe, expect, it } from 'vitest';
import { buildFighterCareer } from './fighter-career';

describe('buildFighterCareer', () => {
  it('derives win/loss totals and double-hit percentage from completed MyClash data', () => {
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-1',
          tournamentId: 'tournament-1',
          tournamentName: 'Longsword Open',
          tournamentSlug: 'longsword-open',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'event-1',
          eventName: 'FAL 2026',
          eventSlug: 'fal-2026',
          eventStatus: 'completed',
          eventStartDate: '2026-03-01',
          eventEndDate: '2026-03-02',
        },
      ],
      matches: [
        {
          id: 'match-win',
          tournamentId: 'tournament-1',
          status: 'completed',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'reg-2',
          winnerRegistrationId: 'reg-1',
          endReason: null,
          redScore: 5,
          blueScore: 2,
          startedAt: null,
          scheduledAt: '2026-03-01T10:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M1',
          opponentName: 'Blue Fighter',
        },
        {
          id: 'match-loss',
          tournamentId: 'tournament-1',
          status: 'completed',
          redRegistrationId: 'reg-3',
          blueRegistrationId: 'reg-1',
          winnerRegistrationId: 'reg-3',
          endReason: null,
          redScore: 4,
          blueScore: 3,
          startedAt: null,
          scheduledAt: '2026-03-01T11:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M2',
          opponentName: 'Red Fighter',
        },
      ],
      exchanges: [
        { id: 'ex-1', matchId: 'match-win', type: 'double', voided: false },
        { id: 'ex-2', matchId: 'match-win', type: 'clean', voided: false },
        { id: 'ex-3', matchId: 'match-loss', type: 'double', voided: true },
        { id: 'ex-4', matchId: 'match-loss', type: 'afterblow', voided: false },
      ],
      leagueRankings: [],
    });

    expect(career.stats.overall).toMatchObject({
      wins: 1,
      losses: 1,
      matches: 2,
      doubleHits: 1,
      exchanges: 3,
      doubleHitPercentage: 33.33,
    });
    expect(career.stats.byWeapon).toEqual([
      expect.objectContaining({
        weapon: 'Longsword',
        wins: 1,
        losses: 1,
        doubleHitPercentage: 33.33,
      }),
    ]);
  });

  it('counts a doubles-ceiling bout as a LOSS, not as a match nobody lost', () => {
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-1',
          tournamentId: 'tournament-1',
          tournamentName: 'Longsword Open',
          tournamentSlug: 'longsword-open',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'event-1',
          eventName: 'FAL 2026',
          eventSlug: 'fal-2026',
          eventStatus: 'completed',
          eventStartDate: '2026-03-01',
          eventEndDate: '2026-03-02',
        },
      ],
      matches: [
        {
          id: 'match-win',
          tournamentId: 'tournament-1',
          status: 'completed',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'reg-2',
          winnerRegistrationId: 'reg-1',
          endReason: null,
          redScore: 5,
          blueScore: 2,
          startedAt: null,
          scheduledAt: '2026-03-01T10:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M1',
          opponentName: 'Blue Fighter',
        },
        {
          id: 'match-loss',
          tournamentId: 'tournament-1',
          status: 'completed',
          redRegistrationId: 'reg-3',
          blueRegistrationId: 'reg-1',
          winnerRegistrationId: null,
          endReason: 'max_doubles',
          redScore: 0,
          blueScore: 0,
          startedAt: null,
          scheduledAt: '2026-03-01T11:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M2',
          opponentName: 'Red Fighter',
        },
      ],
      exchanges: [
        { id: 'ex-1', matchId: 'match-win', type: 'double', voided: false },
        { id: 'ex-2', matchId: 'match-win', type: 'clean', voided: false },
        { id: 'ex-3', matchId: 'match-loss', type: 'double', voided: true },
        { id: 'ex-4', matchId: 'match-loss', type: 'afterblow', voided: false },
      ],
      leagueRankings: [],
    });

    // Still a loss. With no winner recorded it used to be counted in `matches`
    // and in NEITHER column, quietly inflating the denominator of every win
    // rate on the profile.
    expect(career.stats.overall).toMatchObject({ wins: 1, losses: 1, matches: 2 });
    // And the form badge says L, so the streak does not survive a bout both
    // fighters lost — it read D there, from the same missing winner.
    expect(career.recentForm.map((f) => f.outcome)).toContain('loss');
    expect(career.recentForm.every((f) => f.outcome !== 'draw')).toBe(true);
  });

  it('scores a 3-1 TIME-OUT the same way the strip and the standings do', () => {
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-1',
          tournamentId: 'tournament-1',
          tournamentName: 'Longsword Open',
          tournamentSlug: 'longsword-open',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'event-1',
          eventName: 'FAL 2026',
          eventSlug: 'fal-2026',
          eventStatus: 'completed',
          eventStartDate: '2026-03-01',
          eventEndDate: '2026-03-02',
        },
      ],
      matches: [
        {
          id: 'match-win',
          tournamentId: 'tournament-1',
          status: 'completed',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'reg-2',
          winnerRegistrationId: 'reg-1',
          endReason: null,
          redScore: 5,
          blueScore: 2,
          startedAt: null,
          scheduledAt: '2026-03-01T10:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M1',
          opponentName: 'Blue Fighter',
        },
        {
          id: 'match-loss',
          tournamentId: 'tournament-1',
          status: 'completed',
          redRegistrationId: 'reg-3',
          blueRegistrationId: 'reg-1',
          // As the clock stores a time-out now: the leader as winner, `time_limit`.
          winnerRegistrationId: 'reg-3',
          endReason: 'time_limit',
          redScore: 3,
          blueScore: 1,
          startedAt: null,
          scheduledAt: '2026-03-01T11:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M2',
          opponentName: 'Red Fighter',
        },
      ],
      exchanges: [
        { id: 'ex-1', matchId: 'match-win', type: 'double', voided: false },
        { id: 'ex-2', matchId: 'match-win', type: 'clean', voided: false },
        { id: 'ex-3', matchId: 'match-loss', type: 'double', voided: true },
        { id: 'ex-4', matchId: 'match-loss', type: 'afterblow', voided: false },
      ],
      leagueRankings: [],
    });

    // reg-1 is BLUE here and lost on time 1-3. Three surfaces of one profile
    // used to give one such bout three answers: the match-history strip said
    // win/loss off the score, this tally counted it in `matches` and in NEITHER
    // column, and the form badge below said D. They read one rule now.
    expect(career.stats.overall).toMatchObject({ wins: 1, losses: 1, matches: 2 });
    // Same rule, same answer, so the badge and the streak agree with the tally.
    expect(career.recentForm.map((f) => f.outcome)).toContain('loss');
    expect(career.recentForm.every((f) => f.outcome !== 'draw')).toBe(true);
  });

  it('reads a finished bout with no winner as a DRAW in the tally and the badge alike', () => {
    // 3-1 with no stored winner: the score does not decide a finished bout (spec
    // 2026-11-27-bout-result-is-stored). Both surfaces say draw, none says a win.
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-1',
          tournamentId: 'tournament-1',
          tournamentName: 'Longsword Open',
          tournamentSlug: 'longsword-open',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'event-1',
          eventName: 'FAL 2026',
          eventSlug: 'fal-2026',
          eventStatus: 'completed',
          eventStartDate: '2026-03-01',
          eventEndDate: '2026-03-02',
        },
      ],
      matches: [
        {
          id: 'match-level-record',
          tournamentId: 'tournament-1',
          status: 'completed',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'reg-2',
          winnerRegistrationId: null,
          endReason: 'time_limit',
          redScore: 3,
          blueScore: 1,
          startedAt: null,
          scheduledAt: '2026-03-01T10:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M1',
          opponentName: 'Blue Fighter',
        },
      ],
      exchanges: [],
      leagueRankings: [],
    });

    expect(career.stats.overall).toMatchObject({ wins: 0, losses: 0, matches: 1 });
    expect(career.recentForm.map((f) => f.outcome)).toEqual(['draw']);
  });

  // Regression: stats used to require the fighter's TOURNAMENT to be
  // status='completed'. Nothing ever sets that (the ticker only transitions
  // events, and only a manual organiser PATCH flips a tournament), so a fully
  // played tournament left at 'published' reported zeros across every tile
  // while the fighter's own penalty cards — which never had that gate — showed
  // real data. A match now counts as soon as the MATCH itself is completed.
  it('counts completed matches in a tournament that is still open', () => {
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-1',
          tournamentId: 'tournament-live',
          tournamentName: 'Sidesword Open',
          tournamentSlug: 'sidesword-open',
          // Never flipped to 'completed' by the organiser…
          tournamentStatus: 'published',
          weapon: 'Sidesword',
          eventId: 'event-live',
          eventName: 'Fosse aux Lions 2027',
          eventSlug: 'fosse-aux-lions-2027',
          eventStatus: 'published',
          eventStartDate: '2027-04-10',
          eventEndDate: '2027-04-11',
        },
      ],
      matches: [
        {
          id: 'match-win',
          tournamentId: 'tournament-live',
          status: 'completed',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'reg-2',
          winnerRegistrationId: 'reg-1',
          endReason: null,
          redScore: 5,
          blueScore: 1,
          startedAt: null,
          scheduledAt: '2027-04-10T10:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M1',
          opponentName: 'Blue Fighter',
        },
        // …still in play, so it must NOT count.
        {
          id: 'match-running',
          tournamentId: 'tournament-live',
          status: 'running',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'reg-3',
          winnerRegistrationId: null,
          endReason: null,
          redScore: 2,
          blueScore: 2,
          startedAt: null,
          scheduledAt: '2027-04-10T11:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M2',
          opponentName: 'Other Fighter',
        },
      ],
      exchanges: [
        { id: 'ex-1', matchId: 'match-win', type: 'double', voided: false },
        { id: 'ex-2', matchId: 'match-win', type: 'clean', voided: false },
        // Belongs to the running match — excluded with it.
        { id: 'ex-3', matchId: 'match-running', type: 'double', voided: false },
      ],
      leagueRankings: [],
    });

    expect(career.stats.overall).toMatchObject({
      matches: 1,
      wins: 1,
      losses: 0,
      doubleHits: 1,
      exchanges: 2,
      doubleHitPercentage: 50,
    });
    expect(career.stats.byEvent).toEqual([
      expect.objectContaining({ eventId: 'event-live', weapon: 'Sidesword', matches: 1, wins: 1 }),
    ]);
    expect(career.recentForm).toHaveLength(1);
    expect(career.currentStreak).toEqual({ kind: 'win', count: 1 });
  });

  it('treats a fought-but-open event as attended, not upcoming', () => {
    const registration = {
      id: 'reg-1',
      tournamentId: 'tournament-live',
      tournamentName: 'Sidesword Open',
      tournamentSlug: 'sidesword-open',
      tournamentStatus: 'published',
      weapon: 'Sidesword',
      eventId: 'event-live',
      eventName: 'Fosse aux Lions 2027',
      eventSlug: 'fosse-aux-lions-2027',
      eventStatus: 'published',
      eventStartDate: '2027-04-10',
      eventEndDate: '2027-04-11',
    };
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        registration,
        // Registered, not yet fought — genuinely upcoming.
        {
          ...registration,
          id: 'reg-future',
          tournamentId: 'tournament-future',
          eventId: 'event-future',
          eventName: 'Next Event',
          eventSlug: 'next-event',
        },
      ],
      matches: [
        {
          id: 'match-win',
          tournamentId: 'tournament-live',
          status: 'completed',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'reg-2',
          winnerRegistrationId: 'reg-1',
          endReason: null,
          redScore: 5,
          blueScore: 1,
          startedAt: null,
          scheduledAt: '2027-04-10T10:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: 'P1-M1',
          opponentName: 'Blue Fighter',
        },
      ],
      exchanges: [],
      leagueRankings: [],
    });

    expect(career.eventParticipation).toEqual([expect.objectContaining({ eventId: 'event-live' })]);
    expect(career.upcoming.map((registration) => registration.eventId)).toEqual(['event-future']);
    // Only the tournament with a completed match counts as attended.
    expect(career.tournamentsAttended).toBe(1);
    // Listed so the client can show it, but unranked — no medal mid-play.
    expect(career.tournamentPlacements).toEqual([
      expect.objectContaining({ tournamentId: 'tournament-live', place: null }),
    ]);
  });

  it('separates upcoming registrations from completed event participation', () => {
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-complete',
          tournamentId: 'tournament-complete',
          tournamentName: 'Rapier Open',
          tournamentSlug: 'rapier-open',
          tournamentStatus: 'completed',
          weapon: 'Rapier',
          eventId: 'event-complete',
          eventName: 'Past Event',
          eventSlug: 'past-event',
          eventStatus: 'completed',
          eventStartDate: '2025-05-01',
          eventEndDate: '2025-05-02',
        },
        {
          id: 'reg-next',
          tournamentId: 'tournament-next',
          tournamentName: 'Sabre Open',
          tournamentSlug: 'sabre-open',
          tournamentStatus: 'published',
          weapon: 'Sabre',
          eventId: 'event-next',
          eventName: 'Next Event',
          eventSlug: 'next-event',
          eventStatus: 'published',
          eventStartDate: '2026-06-01',
          eventEndDate: '2026-06-02',
        },
      ],
      matches: [],
      exchanges: [],
      leagueRankings: [
        {
          leagueName: 'TF 2026',
          leagueSlug: 'tf-2026',
          rank: 4,
          totalPoints: 20,
          medalCount: 1,
          group: 'Rapier',
        },
      ],
    });

    expect(career.eventParticipation).toHaveLength(1);
    expect(career.eventParticipation[0]?.eventName).toBe('Past Event');
    expect(career.upcoming).toHaveLength(1);
    expect(career.upcoming[0]?.eventName).toBe('Next Event');
    expect(career.leagueRankings).toEqual([
      {
        leagueName: 'TF 2026',
        leagueSlug: 'tf-2026',
        rank: 4,
        totalPoints: 20,
        medalCount: 1,
        group: 'Rapier',
      },
    ]);
  });

  it('fills tournament placements from the placement map and sorts most-recent first', () => {
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-older',
          tournamentId: 't-older',
          tournamentName: 'Spring Cup',
          tournamentSlug: 'spring-cup',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'e-older',
          eventName: 'Spring 2025',
          eventSlug: 'spring-2025',
          eventStatus: 'completed',
          eventStartDate: '2025-04-01',
          eventEndDate: '2025-04-02',
        },
        {
          id: 'reg-newer',
          tournamentId: 't-newer',
          tournamentName: 'Winter Cup',
          tournamentSlug: 'winter-cup',
          tournamentStatus: 'completed',
          weapon: 'Rapier',
          eventId: 'e-newer',
          eventName: 'Winter 2026',
          eventSlug: 'winter-2026',
          eventStatus: 'completed',
          eventStartDate: '2026-01-10',
          eventEndDate: '2026-01-11',
        },
      ],
      matches: [],
      exchanges: [],
      leagueRankings: [],
      placementByRegistrationId: new Map([
        ['reg-older', { place: 1, resultKind: 'champion', totalRanked: 16 }],
        ['reg-newer', { place: 5, resultKind: 'round', totalRanked: 12 }],
      ]),
    });

    // Sorted most-recent first → Winter (2026) before Spring (2025).
    expect(career.tournamentPlacements.map((p) => p.tournamentSlug)).toEqual([
      'winter-cup',
      'spring-cup',
    ]);
    expect(career.tournamentPlacements[0]).toMatchObject({
      tournamentName: 'Winter Cup',
      eventSlug: 'winter-2026',
      place: 5,
      resultKind: 'round',
      totalRanked: 12,
      date: '2026-01-10',
    });
    expect(career.tournamentPlacements[1]).toMatchObject({
      tournamentName: 'Spring Cup',
      place: 1,
      resultKind: 'champion',
      totalRanked: 16,
    });
  });

  it('leaves placement null when no placement map entry exists', () => {
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-1',
          tournamentId: 't-1',
          tournamentName: 'Open',
          tournamentSlug: 'open',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'e-1',
          eventName: 'Event',
          eventSlug: 'event',
          eventStatus: 'completed',
          eventStartDate: '2026-02-01',
          eventEndDate: '2026-02-02',
        },
      ],
      matches: [],
      exchanges: [],
      leagueRankings: [],
    });

    expect(career.tournamentPlacements).toHaveLength(1);
    expect(career.tournamentPlacements[0]).toMatchObject({
      place: null,
      resultKind: null,
      totalRanked: null,
    });
  });

  it('computes recent form (most recent first) and the current streak', () => {
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-1',
          tournamentId: 't-1',
          tournamentName: 'Open',
          tournamentSlug: 'open',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'e-1',
          eventName: 'Event',
          eventSlug: 'event',
          eventStatus: 'completed',
          eventStartDate: '2026-01-01',
          eventEndDate: '2026-01-02',
        },
      ],
      matches: [
        // Oldest: a loss.
        {
          id: 'm1',
          tournamentId: 't-1',
          status: 'completed',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'opp',
          winnerRegistrationId: 'opp',
          endReason: null,
          redScore: 2,
          blueScore: 5,
          startedAt: null,
          scheduledAt: '2026-01-01T09:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: null,
          opponentName: null,
        },
        // Then two wins (newest last).
        {
          id: 'm2',
          tournamentId: 't-1',
          status: 'completed',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'opp',
          winnerRegistrationId: 'reg-1',
          endReason: null,
          redScore: 5,
          blueScore: 3,
          startedAt: null,
          scheduledAt: '2026-01-01T10:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: null,
          opponentName: null,
        },
        {
          id: 'm3',
          tournamentId: 't-1',
          status: 'completed',
          redRegistrationId: 'reg-1',
          blueRegistrationId: 'opp',
          winnerRegistrationId: 'reg-1',
          endReason: null,
          redScore: 5,
          blueScore: 1,
          startedAt: null,
          scheduledAt: '2026-01-01T11:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: null,
          opponentName: null,
        },
      ],
      exchanges: [],
      leagueRankings: [],
    });

    expect(career.recentForm.map((form) => form.outcome)).toEqual(['win', 'win', 'loss']);
    expect(career.recentForm[0]).toMatchObject({
      matchId: 'm3',
      outcome: 'win',
      ourScore: 5,
      opponentScore: 1,
    });
    expect(career.currentStreak).toEqual({ kind: 'win', count: 2 });
  });

  describe('the newest bout first', () => {
    const registration = (id: string, eventStartDate: string | null) => ({
      ...{ id, tournamentId: `t-${id}`, tournamentName: 'Open', tournamentSlug: 'open' },
      ...{ tournamentStatus: 'completed', weapon: 'Longsword', eventId: `e-${id}` },
      ...{ eventName: id, eventSlug: id, eventStatus: 'completed' },
      ...{ eventStartDate, eventEndDate: eventStartDate },
    });
    const bout = (
      id: string,
      registrationId: string,
      won: boolean,
      times: { startedAt?: string; scheduledAt?: string; createdAt?: string; label?: string } = {},
    ) => ({
      ...{ id, tournamentId: `t-${registrationId}`, status: 'completed' },
      ...{ redRegistrationId: registrationId, blueRegistrationId: 'opp' },
      ...{ winnerRegistrationId: won ? registrationId : 'opp', endReason: null },
      ...{ redScore: 0, blueScore: 0, opponentName: null },
      startedAt: times.startedAt ?? null,
      scheduledAt: times.scheduledAt ?? null,
      createdAt: times.createdAt ?? '2026-01-01T00:00:00Z',
      matchNumberLabel: times.label ?? null,
    });
    const careerOf = (
      registrations: ReturnType<typeof registration>[],
      matches: ReturnType<typeof bout>[],
    ) =>
      buildFighterCareer({
        ...{ fighterId: 'f', registrations, matches, exchanges: [], leagueRankings: [] },
      });
    const ids = (career: ReturnType<typeof careerOf>) => career.recentForm.map((f) => f.matchId);

    it('a win of June with no planned time comes before a loss of March', () => {
      const career = careerOf(
        [registration('march', '2026-03-01'), registration('june', '2026-06-01')],
        [
          bout('lost', 'march', false, { scheduledAt: '2026-03-01T10:00:00Z' }),
          bout('won', 'june', true),
        ],
      );
      expect(ids(career)).toEqual(['won', 'lost']);
      expect(career.currentStreak).toEqual({ kind: 'win', count: 1 });
      expect(career.recentForm[0]!.date).toBe('2026-06-01');
    });

    it('two bouts fought in the other order than planned: the clock says which was last', () => {
      const career = careerOf(
        [registration('march', '2026-03-01')],
        [
          bout('planned last', 'march', true, {
            scheduledAt: '2026-03-01T12:00:00Z',
            startedAt: '2026-03-01T09:30:00Z',
          }),
          // The same moment written with another offset still compares as a time.
          bout('fought last', 'march', false, {
            scheduledAt: '2026-03-01T09:00:00Z',
            startedAt: '2026-03-01T13:00:00+01:00',
          }),
        ],
      );
      expect(ids(career)).toEqual(['fought last', 'planned last']);
      expect(career.recentForm[0]!.date).toBe('2026-03-01T13:00:00+01:00');
    });

    it('bouts of one Event with no time at all: the last made, then the last number', () => {
      const career = careerOf(
        [registration('march', '2026-03-01')],
        [
          bout('pool 1', 'march', false, { label: 'L1-P1-M01' }),
          bout('final', 'march', true, { createdAt: '2026-03-01T15:00:00Z', label: 'F' }),
          bout('pool 2', 'march', true, { label: 'L1-P1-M02' }),
        ],
      );
      expect(ids(career)).toEqual(['final', 'pool 2', 'pool 1']);
      expect(career.currentStreak).toEqual({ kind: 'win', count: 2 });
    });
  });

  it('buckets combat stats per event × weapon as raw (unfinalized) counts', () => {
    const career = buildFighterCareer({
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-ls',
          tournamentId: 't-ls',
          tournamentName: 'Longsword',
          tournamentSlug: 'longsword',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'event-1',
          eventName: 'FAL 2026',
          eventSlug: 'fal-2026',
          eventStatus: 'completed',
          eventStartDate: '2026-03-01',
          eventEndDate: '2026-03-02',
        },
        {
          id: 'reg-rap',
          tournamentId: 't-rap',
          tournamentName: 'Rapier',
          tournamentSlug: 'rapier',
          tournamentStatus: 'completed',
          weapon: 'Rapier',
          eventId: 'event-2',
          eventName: 'Winter 2026',
          eventSlug: 'winter-2026',
          eventStatus: 'completed',
          eventStartDate: '2026-01-05',
          eventEndDate: '2026-01-06',
        },
      ],
      matches: [
        {
          id: 'm-ls-win',
          tournamentId: 't-ls',
          status: 'completed',
          redRegistrationId: 'reg-ls',
          blueRegistrationId: 'opp',
          winnerRegistrationId: 'reg-ls',
          endReason: null,
          redScore: 5,
          blueScore: 1,
          startedAt: null,
          scheduledAt: '2026-03-01T10:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: null,
          opponentName: null,
        },
        {
          id: 'm-rap-loss',
          tournamentId: 't-rap',
          status: 'completed',
          redRegistrationId: 'reg-rap',
          blueRegistrationId: 'opp',
          winnerRegistrationId: 'opp',
          endReason: null,
          redScore: 2,
          blueScore: 5,
          startedAt: null,
          scheduledAt: '2026-01-05T10:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          matchNumberLabel: null,
          opponentName: null,
        },
      ],
      exchanges: [
        { id: 'ex-1', matchId: 'm-ls-win', type: 'double', voided: false },
        { id: 'ex-2', matchId: 'm-ls-win', type: 'clean', voided: false },
        { id: 'ex-3', matchId: 'm-rap-loss', type: 'clean', voided: false },
      ],
      leagueRankings: [],
    });

    expect(career.stats.byEvent).toEqual(
      expect.arrayContaining([
        {
          eventKey: 'event-1',
          eventId: 'event-1',
          eventName: 'FAL 2026',
          weapon: 'Longsword',
          matches: 1,
          wins: 1,
          losses: 0,
          doubleHits: 1,
          exchanges: 2,
        },
        {
          eventKey: 'event-2',
          eventId: 'event-2',
          eventName: 'Winter 2026',
          weapon: 'Rapier',
          matches: 1,
          wins: 0,
          losses: 1,
          doubleHits: 0,
          exchanges: 1,
        },
      ]),
    );
    // Buckets are raw — no server-derived rate fields (client re-derives).
    expect(career.stats.byEvent[0]).not.toHaveProperty('winLossRatio');
    expect(career.stats.byEvent[0]).not.toHaveProperty('doubleHitPercentage');
  });

  it('enriches received penalties with event + weapon, only on the private path', () => {
    const base = {
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-ls',
          tournamentId: 't-ls',
          tournamentName: 'Longsword',
          tournamentSlug: 'longsword',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'event-1',
          eventName: 'FAL 2026',
          eventSlug: 'fal-2026',
          eventStatus: 'completed',
          eventStartDate: '2026-03-01',
          eventEndDate: '2026-03-02',
        },
      ],
      matches: [],
      exchanges: [],
      leagueRankings: [],
    };

    // No penalties supplied → the field is omitted (public projection).
    expect(buildFighterCareer(base).penalties).toBeUndefined();

    const career = buildFighterCareer({
      ...base,
      penalties: [
        { registrationId: 'reg-ls', card: 'yellow', category: 'Sortie de Lice' },
        { registrationId: 'reg-ls', card: 'red', category: 'Sortie de Lice' },
        // A card whose registration isn't in the career set is dropped.
        { registrationId: 'unknown-reg', card: 'black', category: 'Insulte' },
      ],
    });

    expect(career.penalties).toEqual([
      {
        eventKey: 'event-1',
        eventId: 'event-1',
        eventName: 'FAL 2026',
        weapon: 'Longsword',
        card: 'yellow',
        category: 'Sortie de Lice',
      },
      {
        eventKey: 'event-1',
        eventId: 'event-1',
        eventName: 'FAL 2026',
        weapon: 'Longsword',
        card: 'red',
        category: 'Sortie de Lice',
      },
    ]);
  });

  it('places protests made in their event and weapon, only on the private path', () => {
    const registration = (id: string, eventId: string, eventName: string, weapon: string) => ({
      id,
      tournamentId: `t-${id}`,
      tournamentName: weapon,
      tournamentSlug: weapon.toLowerCase(),
      tournamentStatus: 'completed',
      weapon,
      eventId,
      eventName,
      eventSlug: eventId,
      eventStatus: 'completed',
      eventStartDate: '2026-03-01',
      eventEndDate: '2026-03-02',
    });
    const base = {
      fighterId: 'fighter-1',
      registrations: [
        registration('reg-ls', 'event-1', 'FAL 2026', 'Longsword'),
        registration('reg-rap', 'event-2', 'Winter 2026', 'Rapier'),
      ],
      matches: [],
      exchanges: [],
      leagueRankings: [],
    };

    // No protests supplied → the field is omitted (public projection).
    expect(buildFighterCareer(base)).not.toHaveProperty('protests');

    const career = buildFighterCareer({
      ...base,
      protests: [
        { registrationId: 'reg-ls' },
        { registrationId: 'reg-rap' },
        { registrationId: 'reg-ls' },
        // A protest whose registration isn't in the career set is dropped.
        { registrationId: 'unknown-reg' },
      ],
    });

    const fal = {
      eventKey: 'event-1',
      eventId: 'event-1',
      eventName: 'FAL 2026',
      weapon: 'Longsword',
    };
    const winter = {
      eventKey: 'event-2',
      eventId: 'event-2',
      eventName: 'Winter 2026',
      weapon: 'Rapier',
    };
    expect(career.protests).toEqual([fal, winter, fal]);
  });

  it('leaves the cards a fighter received as they are, however many protests she made', () => {
    const base = {
      fighterId: 'fighter-1',
      registrations: [
        {
          id: 'reg-ls',
          tournamentId: 't-ls',
          tournamentName: 'Longsword',
          tournamentSlug: 'longsword',
          tournamentStatus: 'completed',
          weapon: 'Longsword',
          eventId: 'event-1',
          eventName: 'FAL 2026',
          eventSlug: 'fal-2026',
          eventStatus: 'completed',
          eventStartDate: '2026-03-01',
          eventEndDate: '2026-03-02',
        },
      ],
      matches: [],
      exchanges: [],
      leagueRankings: [],
      penalties: [{ registrationId: 'reg-ls', card: 'yellow', category: 'Sortie de Lice' }],
    };
    const without = buildFighterCareer({ ...base, protests: [] });
    const withProtests = buildFighterCareer({
      ...base,
      protests: Array.from({ length: 5 }, () => ({ registrationId: 'reg-ls' })),
    });
    expect(withProtests.protests).toHaveLength(5);
    expect(withProtests.penalties).toEqual(without.penalties);
    expect(withProtests.penalties).toHaveLength(1);
  });
});
