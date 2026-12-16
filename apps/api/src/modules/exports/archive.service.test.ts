import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { danglingReferences } from './archive-references';
import { makeService } from './archive.fixtures';
import { ARCHIVE_COLLECTED_TABLES, TABLE_TO_ARCHIVE_KEY } from './archive.tables';

describe('ArchiveService', () => {
  it('requires organization admin access before returning an event archive', async () => {
    const { service, orgs } = makeService({
      events: [
        { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'draft' },
      ],
    });
    orgs.assertOrgRole.mockRejectedValueOnce(new ForbiddenException('nope'));

    await expect(
      service.generateEventArchive('event-1', 'user-1', { include: 'structure' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(orgs.assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
  });

  it('exports event structure and scoring data as a stable MyClash archive', async () => {
    const { service } = makeService({
      events: [
        { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'draft' },
      ],
      tournaments: [
        { id: 'tournament-1', event_id: 'event-1', slug: 'longsword', name: 'Longsword' },
      ],
      persons: [
        {
          id: 'person-1',
          event_id: 'event-1',
          given_name: 'Anne',
          family_name: 'Smith',
          email: 'a@example.test',
        },
      ],
      registrations: [{ id: 'reg-1', tournament_id: 'tournament-1', person_id: 'person-1' }],
      phases: [{ id: 'phase-1', tournament_id: 'tournament-1', type: 'pool' }],
      pools: [{ id: 'pool-1', phase_id: 'phase-1', name: 'Pool 1' }],
      matches: [
        { id: 'match-1', tournament_id: 'tournament-1', phase_id: 'phase-1', status: 'completed' },
      ],
      exchanges: [
        {
          id: 'exchange-1',
          match_id: 'match-1',
          client_uuid: 'client-1',
          sequence: 1,
          type: 'clean',
        },
      ],
      match_events: [{ id: 'event-row-1', match_id: 'match-1', sequence: 1, type: 'start' }],
    });

    const archive = await service.generateEventArchive('event-1', 'user-1', { include: 'scoring' });

    expect(archive.manifest).toBe('myclash.archive.v1');
    expect(archive.scope).toBe('event');
    expect(archive.include).toBe('scoring');
    expect(archive.data.events).toHaveLength(1);
    expect(archive.data.tournaments).toHaveLength(1);
    expect(archive.data.matches).toHaveLength(1);
    expect(archive.data.exchanges).toHaveLength(1);
    expect(archive.reports.tournaments[0]?.resultsCsv).toContain('match_label');
  });

  it('keeps every hit of a bout of more than 1000, which one read would cut', async () => {
    const { service } = makeService({
      events: [
        { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'draft' },
      ],
      tournaments: [
        { id: 'tournament-1', event_id: 'event-1', slug: 'longsword', name: 'Longsword' },
      ],
      phases: [{ id: 'phase-1', tournament_id: 'tournament-1', type: 'pool' }],
      matches: [
        { id: 'match-1', tournament_id: 'tournament-1', phase_id: 'phase-1', status: 'completed' },
      ],
      exchanges: Array.from({ length: 1005 }, (_, n) => ({
        // Zero-padded: listed in key order, as a read by key returns them.
        id: `exchange-${String(n).padStart(4, '0')}`,
        match_id: 'match-1',
        sequence: n + 1,
        type: 'clean',
      })),
    });

    const archive = await service.generateEventArchive('event-1', 'user-1', { include: 'scoring' });

    expect(archive.data.exchanges).toHaveLength(1005);
    expect(archive.reports.tournaments[0]!.exchangesCsv.split('\n')).toHaveLength(1 + 1005);
  });

  it('excludes scoring rows from structure-only archives', async () => {
    const { service } = makeService({
      events: [
        { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'draft' },
      ],
      tournaments: [
        { id: 'tournament-1', event_id: 'event-1', slug: 'longsword', name: 'Longsword' },
      ],
      phases: [{ id: 'phase-1', tournament_id: 'tournament-1', type: 'pool' }],
      matches: [
        { id: 'match-1', tournament_id: 'tournament-1', phase_id: 'phase-1', status: 'completed' },
      ],
      exchanges: [
        {
          id: 'exchange-1',
          match_id: 'match-1',
          client_uuid: 'client-1',
          sequence: 1,
          type: 'clean',
        },
      ],
    });

    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'structure',
    });

    expect(archive.data.matches).toHaveLength(0);
    expect(archive.data.exchanges).toHaveLength(0);
  });

  it('exports tournament CSV reports with escaped values', async () => {
    const { service } = makeService({
      tournaments: [
        { id: 'tournament-1', event_id: 'event-1', slug: 'longsword', name: 'Longsword' },
      ],
      events: [
        { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'draft' },
      ],
      registrations: [
        { id: 'blue-reg', tournament_id: 'tournament-1', person_id: 'blue-person' },
        { id: 'red-reg', tournament_id: 'tournament-1', person_id: 'red-person' },
      ],
      phases: [{ id: 'phase-1', tournament_id: 'tournament-1', type: 'pool' }],
      persons: [
        {
          id: 'blue-person',
          event_id: 'event-1',
          given_name: 'Bob',
          family_name: 'Club, Jr.',
          email: 'b@example.test',
        },
        {
          id: 'red-person',
          event_id: 'event-1',
          given_name: 'Anne',
          family_name: 'Smith',
          email: 'a@example.test',
        },
      ],
      matches: [
        {
          id: 'match-1',
          phase_id: 'phase-1',
          red_registration_id: 'red-reg',
          blue_registration_id: 'blue-reg',
          red_score: 5,
          blue_score: 3,
          status: 'completed',
          match_number_label: 'Final',
        },
      ],
      exchanges: [
        {
          id: 'exchange-1',
          match_id: 'match-1',
          sequence: 1,
          type: 'clean',
          first_striker_color: 'red',
        },
      ],
    });

    const reports = await service.generateTournamentReportRows('tournament-1', 'user-1');

    expect(reports.results[1]).toContain('Bob Club, Jr.');
    expect(reports.matches[1]).toContain('Final');
    expect(reports.exchanges[0]).toContain('first_striker');
    expect(reports.rankings[0]?.slice(0, 2)).toEqual(['rank', 'name']);
  });

  it('rejects unsupported archives during restore preview', async () => {
    const { service } = makeService();

    await expect(
      service.previewRestore(Buffer.from(JSON.stringify({ manifest: 'something-else' })), 'user-1'),
    ).rejects.toThrow('Unsupported archive format');
  });

  it('blocks copy restore from an archive captured while the source was running', async () => {
    const { service } = makeService({
      events: [
        {
          id: 'target-event',
          organization_id: 'org-1',
          slug: 'target',
          name: 'Target',
          status: 'draft',
        },
      ],
    });
    const archive = {
      manifest: 'myclash.archive.v1',
      version: 1,
      generatedAt: new Date().toISOString(),
      scope: 'event',
      include: 'structure',
      source: { eventId: 'event-1', eventSlug: 'fal', eventName: 'FAL', eventStatus: 'running' },
      data: {
        events: [
          { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'running' },
        ],
      },
      reports: { tournaments: [] },
    };

    await expect(
      service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
        confirmation: 'RESTORE MYCLASH ARCHIVE',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('requires an exact confirmation phrase before restore', async () => {
    const { service } = makeService({
      events: [
        {
          id: 'target-event',
          organization_id: 'org-1',
          slug: 'target',
          name: 'Target',
          status: 'draft',
        },
      ],
    });
    const archive = {
      manifest: 'myclash.archive.v1',
      version: 1,
      generatedAt: new Date().toISOString(),
      scope: 'event',
      include: 'structure',
      source: { eventId: 'event-1', eventSlug: 'fal', eventName: 'FAL', eventStatus: 'completed' },
      data: {
        events: [
          {
            id: 'event-1',
            organization_id: 'org-1',
            slug: 'fal',
            name: 'FAL',
            status: 'completed',
          },
        ],
      },
      reports: { tournaments: [] },
    };

    await expect(
      service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
        targetOrganizationId: 'org-1',
        confirmation: 'wrong',
      }),
    ).rejects.toThrow('confirmation');
  });

  it('copies an event archive with new root identifiers', async () => {
    const { service, inserted } = makeService({
      events: [
        {
          id: 'existing',
          organization_id: 'org-1',
          slug: 'target',
          name: 'Target',
          status: 'draft',
        },
      ],
    });
    const archive = {
      manifest: 'myclash.archive.v1',
      version: 1,
      generatedAt: new Date().toISOString(),
      scope: 'event',
      include: 'structure',
      source: { eventId: 'event-1', eventSlug: 'fal', eventName: 'FAL', eventStatus: 'completed' },
      data: {
        events: [
          {
            id: 'event-1',
            organization_id: 'org-1',
            slug: 'fal',
            name: 'FAL',
            status: 'completed',
          },
        ],
        tournaments: [
          { id: 'tournament-1', event_id: 'event-1', slug: 'longsword', name: 'Longsword' },
        ],
      },
      reports: { tournaments: [] },
    };

    const result = await service.restoreArchiveCopy(
      Buffer.from(JSON.stringify(archive)),
      'user-1',
      {
        targetOrganizationId: 'org-1',
        confirmation: 'RESTORE MYCLASH ARCHIVE',
      },
    );

    expect(result.scope).toBe('event');
    expect(inserted.events?.[0]?.id).not.toBe('event-1');
    expect(inserted.events?.[0]?.slug).toMatch(/^fal-restored-/);
    expect(inserted.tournaments?.[0]?.event_id).toBe(inserted.events?.[0]?.id);
  });

  const scopedRows = () => ({
    events: [
      { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'completed' },
    ],
    tournaments: [{ id: 't-1', event_id: 'event-1', slug: 'ls', name: 'LS' }],
    // Both carry an org-level venue reference that a cross-org copy cannot
    // resolve. `lices.area_id` (0169) and `workshops.venue_id` (0090) were
    // absent from this fixture, which is why nothing noticed neither was being
    // cleared.
    lices: [
      {
        id: 'lice-1',
        event_id: 'event-1',
        name: 'Piste 1',
        venue_id: 'venue-1',
        area_id: 'area-1',
      },
    ],
    workshops: [{ id: 'w-1', event_id: 'event-1', title: 'Drills', venue_id: 'venue-1' }],
    persons: [
      { id: 'p-1', event_id: 'event-1', given_name: 'A', family_name: 'B', email: 'a@b.c' },
      // On a team and on no Registration: a tournament archive finds them through their slot.
      { id: 'p-3', event_id: 'event-1', given_name: 'E', family_name: 'F', email: 'e@f.g' },
    ],
    registrations: [{ id: 'r-1', tournament_id: 't-1', person_id: 'p-1' }],
    // A team with a named seat and an empty one (0281). The database keeps a team out of a
    // Tournament with Registrations; this double does not, and the archive does not ask.
    teams: [{ id: 'tm-1', tournament_id: 't-1', name: 'Team', slug: 'team', size: 3 }],
    team_slots: [
      {
        id: 'ts-1',
        team_id: 'tm-1',
        tournament_id: 't-1',
        position: 1,
        person_id: 'p-3',
        is_captain: true,
      },
      { id: 'ts-2', team_id: 'tm-1', tournament_id: 't-1', position: 2, person_id: null },
    ],
    phases: [
      {
        id: 'ph-1',
        tournament_id: 't-1',
        type: 'pool',
        // A bracket_slots.id inside a JSON column, pointing FORWARD in
        // INSERT_ORDER (bracket_slots is inserted after phases).
        config_json: {
          bronzeSlotId: 'bs-1',
          bracketSize: 8,
          // A drawn pool round's record (0315; S2 part 3): Registration ids, by part and level.
          draw: {
            field: ['r-1'],
            tiePick: ['r-1'],
            tiePicks: [['r-1'], []],
            tiers: { upper: ['r-1'], lower: ['r-1'] },
          },
        },
      },
    ],
    bracket_slots: [{ id: 'bs-1', phase_id: 'ph-1', round: 1, position: 1 }],
    swiss_rounds: [
      {
        id: 'sr-1',
        phase_id: 'ph-1',
        round_number: 1,
        pairing_meta_json: {
          ranked: ['r-1'],
          warnings: [{ code: 'same-club', registrationIds: ['r-1'] }],
          manualAdjustments: [
            { kind: 'swap', aRegistrationId: 'r-1', bRegistrationId: 'r-1', warnings: [] },
            {
              kind: 'set-sides',
              matchId: 'm-1',
              from: { red: 'r-1', blue: null },
              to: { red: 'r-1', blue: null },
              warnings: [{ code: 'creates-rematch', registrationIds: ['r-1'] }],
              // An auth user, not an event-scoped row — must pass through.
              byUserId: 'user-9',
            },
          ],
          generatedAt: '2026-01-01T00:00:00Z',
        },
      },
    ],
    // Withdrawn in an archive made before 0243: no `withdrawn_by`.
    swiss_entrants: [
      { id: 'se-1', phase_id: 'ph-1', registration_id: 'r-1', withdrawn_at_round: 2 },
    ],
    // A clock press a pad sent with its own id (0221).
    match_events: [
      { id: 'me-1', match_id: 'm-1', sequence: 1, type: 'start', client_uuid: 'cu-press-1' },
    ],
    exchanges: [
      { id: 'ex-1', match_id: 'm-1', client_uuid: 'cu-ex-1', sequence: 1 },
      // A correction pointing at the exchange it replaced (0019).
      {
        id: 'ex-2',
        match_id: 'm-1',
        client_uuid: 'cu-ex-2',
        sequence: 2,
        corrected_exchange_id: 'ex-1',
      },
    ],
    // The copy of its rules the bout holds, and one it held before (0229).
    // In key order, as the read double expects (archive.fixtures.ts): a page then starts after it.
    match_rules: [
      { id: 'mr-before', tournament_id: 't-1', ruleset_code: 'TF_v1', digest: 'd-before' },
      { id: 'mr-now', tournament_id: 't-1', ruleset_code: 'TF_v1', digest: 'd-now' },
    ],
    matches: [
      {
        id: 'm-1',
        phase_id: 'ph-1',
        tournament_id: 't-1',
        status: 'completed',
        red_registration_id: 'r-1',
        // Reopened once at the source (0222).
        back_in_play_at: '2026-01-01T10:10:00Z',
        match_rules_id: 'mr-now',
        earlier_rules_ids: ['mr-before'],
        // Its copy's engine pair and hash, on its own row as from 0229 until 0232: an archive
        // made then carries them.
        ruleset_code: 'TF_v1',
        ruleset_version: '1.0.0',
        ruleset_content_hash: 'hash-now',
      },
    ],
    referee_skills: [{ id: 'skill-custom', event_id: 'event-1', name: 'Custom', is_system: false }],
    event_referees: [{ id: 'er-1', event_id: 'event-1', person_id: 'gp-1' }],
    event_referee_tournaments: [{ event_id: 'event-1', person_id: 'gp-1', tournament_id: 't-1' }],
    event_hidden_skills: [{ event_id: 'event-1', skill_id: 'skill-custom' }],
    referee_assignments: [
      { id: 'ra-1', event_id: 'event-1', person_id: 'gp-1', match_id: 'm-1', role: 'skill-custom' },
    ],
    event_programme_blocks: [
      {
        id: 'pb-1',
        event_id: 'event-1',
        competition_id: 't-1',
        block_type: 'competition',
        label: 'Pools',
        start_time: '09:00',
        end_time: '10:00',
      },
    ],
    event_programme_configs: [
      {
        event_id: 'event-1',
        // A Tournament's own lengths name it inside the JSON. The sentinel sweep
        // below is what proves a restore remaps that id.
        config_json: {
          poolMatchDurationMinutes: 5,
          tournaments: [{ tournamentId: 't-1', poolMatchDurationMinutes: 7 }],
        },
      },
    ],
    workshop_breaks: [
      { id: 'wb-1', event_id: 'event-1', day_index: 0, start_time: '12:00', end_time: '13:00' },
    ],
    event_venues: [{ id: 'ev-1', event_id: 'event-1', venue_id: 'venue-1' }],
    tournament_phase_venues: [
      { id: 'tpv-1', tournament_id: 't-1', phase_kind: 'pool', venue_id: 'venue-1' },
    ],
    event_instructors: [{ event_id: 'event-1', person_id: 'gp-2' }],
    match_penalties: [
      {
        id: 'mp-1',
        client_uuid: 'cu-1',
        match_id: 'm-1',
        tournament_id: 't-1',
        registration_id: 'r-1',
        ruleset_id: 'rs-1',
        ruleset_entry_id: 're-1',
        sequence: 1,
        card: 'yellow',
        occurred_at: '2026-01-01T00:00:00Z',
      },
    ],
    match_forfeits: [
      {
        id: 'mf-1',
        match_id: 'm-1',
        tournament_id: 't-1',
        forfeiting_registration_id: 'r-1',
        replacement_registration_id: 'r-1',
        winner_registration_id: 'r-1',
        reason: 'injury',
        score_policy: 'keep_current',
        // Three ids the column sweep cannot see: one in an array, two nested.
        downstream_match_ids: ['m-1'],
        previous_match_state: { status: 'running', winner_registration_id: 'r-1' },
        previous_registration_state: { id: 'r-1', status: 'checked_in' },
      },
    ],
    tournament_penalty_reviews: [
      {
        id: 'tpr-1',
        tournament_id: 't-1',
        registration_id: 'r-1',
        review_type: 'second_black_card',
        status: 'pending',
        black_card_count: 2,
        // match_penalties.id values, in an array inside a JSON column, the one card
        // that reopened a dismissed review, and the cards an answer covered (0240).
        payload_json: {
          penaltyIds: ['mp-1'],
          reopenedFrom: 'dismissed',
          reopenedBy: 'mp-1',
          answeredIds: ['mp-1'],
          answeredPenaltyIds: ['mp-1'],
        },
      },
    ],
    referee_compensation_event_settings: [{ event_id: 'event-1', plan_id: 'plan-1' }],
  });

  /**
   * An organiser corrected the team Match, won by the second team, for the first: both snapshots
   * name a winner by team.
   */
  const TEAM_FORFEIT = {
    id: 'mf-team',
    match_id: 'm-team',
    tournament_id: 't-1',
    forfeiting_team_id: 'tm-2',
    winner_team_id: 'tm-1',
    reason: 'admin_correction',
    score_policy: 'explicit',
    can_continue: true,
    fighter_outcome: null,
    previous_match_state: { status: 'completed', winner_team_id: 'tm-2' },
    resulting_match_state: { status: 'completed', winner_team_id: 'tm-1' },
  };

  /**
   * `scopedRows()` with a team bout (0282): a second team, a team in a Pool, a team Match won by
   * the first team, its correction, and a protest the second team filed. Kept apart so the tests
   * that expect the one bout of `scopedRows()` still find exactly one.
   */
  const teamSideRows = () => {
    const rows = scopedRows();
    return {
      ...rows,
      teams: [
        ...rows.teams,
        { id: 'tm-2', tournament_id: 't-1', name: 'Rivals', slug: 'rivals', size: 3 },
      ],
      pools: [{ id: 'pool-1', phase_id: 'ph-1' }],
      pool_members: [{ id: 'pm-team', pool_id: 'pool-1', team_id: 'tm-1' }],
      matches: [
        ...rows.matches,
        {
          id: 'm-team',
          phase_id: 'ph-1',
          status: 'completed',
          red_team_id: 'tm-1',
          blue_team_id: 'tm-2',
          winner_team_id: 'tm-1',
          match_rules_id: 'mr-now',
        },
      ],
      match_forfeits: [...rows.match_forfeits, TEAM_FORFEIT],
      match_protests: [
        {
          id: 'mpr-team',
          client_uuid: 'cu-protest',
          match_id: 'm-team',
          tournament_id: 't-1',
          team_id: 'tm-2',
          sequence: 1,
          occurred_at: '2026-01-01T00:00:00Z',
        },
      ],
    };
  };

  it('captures the newly-wired scoped tables in an event archive', async () => {
    const { service } = makeService(scopedRows());
    const archive = await service.generateEventArchive('event-1', 'user-1', { include: 'scoring' });

    expect(archive.data.refereeSkills).toHaveLength(1);
    expect(archive.data.eventReferees).toHaveLength(1);
    expect(archive.data.eventRefereeTournaments).toHaveLength(1);
    expect(archive.data.eventHiddenSkills).toHaveLength(1);
    expect(archive.data.eventInstructors).toHaveLength(1);
    expect(archive.data.eventProgrammeBlocks).toHaveLength(1);
    expect(archive.data.eventProgrammeConfigs).toHaveLength(1);
    expect(archive.data.workshopBreaks).toHaveLength(1);
    expect(archive.data.eventVenues).toHaveLength(1);
    expect(archive.data.tournamentPhaseVenues).toHaveLength(1);
    expect(archive.data.matchPenalties).toHaveLength(1);
    expect(archive.data.matchForfeits).toHaveLength(1);
    expect(archive.data.refereeCompensationEventSettings).toHaveLength(1);
  });

  it('restores scoped tables into a same-org copy with remapped ids', async () => {
    const { service, inserted } = makeService({
      ...scopedRows(),
      // The Event's compensation plan is its own club's, so the restore keeps
      // it (ruling 69; archive-pins.test.ts holds the other cases).
      referee_compensation_plans: [
        { id: 'plan-1', organization_id: 'org-1', built_in: false, public_visibility: false },
      ],
      // second event row so the restore target lookup / slug check has data
    });
    const archive = await service.generateEventArchive('event-1', 'user-1', { include: 'scoring' });

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    const newEventId = inserted.events?.[0]?.id as string;
    expect(newEventId).not.toBe('event-1');

    // scoped children carried and re-parented to the new event/tournament
    expect(inserted.event_programme_blocks?.[0]?.event_id).toBe(newEventId);
    expect(inserted.workshop_breaks?.[0]?.event_id).toBe(newEventId);
    expect(inserted.event_referees?.[0]?.event_id).toBe(newEventId);
    // global-person references pass through unchanged (not copied)
    expect(inserted.event_referees?.[0]?.person_id).toBe('gp-1');

    // client_uuid is regenerated to keep the offline idempotency key unique
    expect(inserted.match_penalties?.[0]?.client_uuid).not.toBe('cu-1');
    // same-org: org-level references (ruleset, venue) are preserved
    expect(inserted.match_penalties?.[0]?.ruleset_id).toBe('rs-1');
    expect(inserted.event_venues?.[0]?.venue_id).toBe('venue-1');
    expect(inserted.referee_compensation_event_settings?.[0]?.plan_id).toBe('plan-1');

    // custom referee skill id is regenerated, and every reference to it follows
    const newSkillId = inserted.referee_skills?.[0]?.id as string;
    expect(newSkillId).not.toBe('skill-custom');
    expect(inserted.referee_assignments?.[0]?.role).toBe(newSkillId);
    expect(inserted.event_hidden_skills?.[0]?.skill_id).toBe(newSkillId);
  });

  /**
   * A restore must produce a SELF-CONTAINED copy. `mapFk` returns early on
   * anything that is not a top-level string, so every id nested in an array or
   * an object survived verbatim and kept pointing into the source event — with
   * the FK satisfied, because the source rows still exist, so nothing ever
   * complained. Same shape as the `bye_registration_id` miss above, one level
   * down.
   *
   * One test per leak class. `restoreScoped()` runs the round trip once.
   */
  describe('ids nested inside JSON columns', () => {
    async function restoreScoped() {
      const { service, inserted } = makeService(scopedRows());
      const archive = await service.generateEventArchive('event-1', 'user-1', {
        include: 'scoring',
      });
      await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
        targetOrganizationId: 'org-1',
        confirmation: 'RESTORE MYCLASH ARCHIVE',
      });
      return {
        inserted,
        matchId: inserted.matches?.[0]?.id as string,
        registrationId: inserted.registrations?.[0]?.id as string,
        slotId: inserted.bracket_slots?.[0]?.id as string,
        forfeit: inserted.match_forfeits?.[0] as Record<string, unknown>,
        swissRound: inserted.swiss_rounds?.[0] as Record<string, unknown>,
      };
    }

    it('remaps an ARRAY of ids (match_forfeits.downstream_match_ids)', async () => {
      const { forfeit, matchId } = await restoreScoped();
      expect(matchId, 'the match is copied under a new id').not.toBe('m-1');
      expect(forfeit['downstream_match_ids']).toEqual([matchId]);
    });

    it('remaps ids nested in an OBJECT (match_forfeits.previous_match_state)', async () => {
      const { forfeit, registrationId } = await restoreScoped();
      expect(registrationId).not.toBe('r-1');
      expect(forfeit['previous_match_state']).toMatchObject({
        status: 'running',
        winner_registration_id: registrationId,
      });
    });

    it('leaves out the status a forfeit found, which an archive made before 0241 carries', async () => {
      // The table has no such column since 0241: an insert naming it is refused (PGRST204).
      const { forfeit } = await restoreScoped();
      expect(forfeit).not.toHaveProperty('previous_registration_state');
    });

    it('remaps a FORWARD reference — phases.config_json.bronzeSlotId', async () => {
      // bracket_slots is inserted AFTER phases, so this only resolves because
      // the id-map pre-seed runs as its own pass over the whole INSERT_ORDER.
      const { inserted, slotId } = await restoreScoped();
      expect(slotId, 'the slot is copied under a new id').not.toBe('bs-1');
      expect(inserted.phases?.[0]?.config_json).toMatchObject({
        bronzeSlotId: slotId,
        bracketSize: 8,
      });
    });

    // A restore that left them would point a round's draw at Fighters of the archived Event.
    it("remaps every Registration of a pool round's draw record, by part and by level", async () => {
      const { inserted, registrationId } = await restoreScoped();
      expect(registrationId).not.toBe('r-1');
      expect((inserted.phases?.[0]?.config_json as { draw: unknown }).draw).toEqual({
        field: [registrationId],
        tiePick: [registrationId],
        tiePicks: [[registrationId], []],
        tiers: { upper: [registrationId], lower: [registrationId] },
      });
    });

    it('remaps every id shape in swiss_rounds.pairing_meta_json', async () => {
      const { swissRound, registrationId, matchId } = await restoreScoped();
      const meta = swissRound['pairing_meta_json'] as Record<string, unknown>;

      expect(meta['ranked']).toEqual([registrationId]);
      expect(meta['warnings']).toEqual([{ code: 'same-club', registrationIds: [registrationId] }]);

      const adjustments = meta['manualAdjustments'] as Array<Record<string, unknown>>;
      // A `swap` entry names two registrations directly...
      expect(adjustments[0]).toMatchObject({
        aRegistrationId: registrationId,
        bRegistrationId: registrationId,
      });
      // ...a `set-sides` entry names a match and both side pairs.
      expect(adjustments[1]).toMatchObject({
        matchId,
        from: { red: registrationId, blue: null },
        to: { red: registrationId, blue: null },
        // An auth user is not an event-scoped row: it passes through.
        byUserId: 'user-9',
      });
      expect(adjustments[1]?.['warnings']).toEqual([
        { code: 'creates-rematch', registrationIds: [registrationId] },
      ]);
    });

    it('remaps the self-referencing exchanges.corrected_exchange_id', async () => {
      // Not nested at all — a plain column the sweep simply never listed.
      const { inserted } = await restoreScoped();
      const restored = inserted.exchanges as Array<Record<string, unknown>>;
      const original = restored.find((row) => row['sequence'] === 1);
      const correction = restored.find((row) => row['sequence'] === 2);
      expect(original?.['id']).not.toBe('ex-1');
      expect(correction?.['corrected_exchange_id']).toBe(original?.['id']);
    });

    it('copies a clock press with no id: the bout it was pressed on keeps the id', async () => {
      // `match_events.client_uuid` is unique. A copy that kept it could not be
      // restored beside its source: the insert would fail on the index.
      const { inserted, matchId } = await restoreScoped();
      expect(inserted.match_events).toEqual([
        expect.objectContaining({ match_id: matchId, type: 'start', client_uuid: null }),
      ]);
    });

    it("copies a bout's copy of its rules under a new id, the bout pointing at it", async () => {
      // A finished bout keeps the rules it ended under: its copy travels with it, remapped to the
      // restored Tournament. The copies it held before are the source's history, not the copy's.
      const { inserted, matchId } = await restoreScoped();
      const copies = inserted.match_rules as Array<Record<string, unknown>>;
      const now = copies.find((row) => row['digest'] === 'd-now');
      expect(now?.['id']).not.toBe('mr-now');
      expect(now?.['tournament_id']).toBe(inserted.tournaments?.[0]?.id);
      expect(inserted.matches).toEqual([
        expect.objectContaining({
          id: matchId,
          match_rules_id: now?.['id'],
          earlier_rules_ids: [],
        }),
      ]);
    });

    it('copies a bout without the engine pair and hash its row carried before 0232', async () => {
      // The bout has no such columns now: an insert naming one is refused (PGRST204). Its copy
      // holds them, and travels with it.
      const { service, inserted } = makeService(scopedRows());
      const archive = await service.generateEventArchive('event-1', 'user-1', {
        include: 'scoring',
      });
      expect(archive.data.matches?.[0], 'the archive carries them').toMatchObject({
        ruleset_code: 'TF_v1',
        ruleset_version: '1.0.0',
        ruleset_content_hash: 'hash-now',
      });

      await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
        targetOrganizationId: 'org-1',
        confirmation: 'RESTORE MYCLASH ARCHIVE',
      });

      const bout = inserted.matches?.[0];
      expect(bout).not.toHaveProperty('ruleset_code');
      expect(bout).not.toHaveProperty('ruleset_version');
      expect(bout).not.toHaveProperty('ruleset_content_hash');
      expect(bout).toMatchObject({ status: 'completed' });
    });

    it('copies a bout with no mark of when it was put back in play', async () => {
      // The mark refuses the presses a tablet made before it. No tablet holds
      // a press for the copy.
      const { inserted, matchId } = await restoreScoped();
      expect(inserted.matches).toEqual([
        expect.objectContaining({ id: matchId, status: 'completed', back_in_play_at: null }),
      ]);
    });

    it('remaps the penalty ids a second-black-card review names', async () => {
      // Found by the schema-scan gate, not by review: `payload_json` holds the
      // `match_penalties.id`s that triggered the review, and a restored copy
      // named the SOURCE event's penalties. The FK is not declared, so nothing
      // could ever have complained — confirming or dismissing the copy's review
      // would have read another event's cards.
      const { inserted } = await restoreScoped();
      const penaltyId = inserted.match_penalties?.[0]?.id as string;
      expect(penaltyId, 'the penalty is copied under a new id').not.toBe('mp-1');
      expect(inserted.tournament_penalty_reviews?.[0]?.payload_json).toEqual({
        penaltyIds: [penaltyId],
        reopenedFrom: 'dismissed',
        reopenedBy: penaltyId,
        answeredIds: [penaltyId],
        answeredPenaltyIds: [penaltyId],
      });
    });

    it('fills what a Fighter’s status is worked out from, on an archive made before 0240', async () => {
      // The rules of the fill: `archive-fighter-status.test.ts`. This holds that the restore asks.
      const { inserted } = await restoreScoped();
      expect(inserted.registrations?.[0]).toHaveProperty('entry_status');
      expect(inserted.registrations?.[0]).toHaveProperty('out_since');
      expect(inserted.match_forfeits?.[0]).toHaveProperty('fighter_outcome');
    });

    it('closes a forfeit that names its reserve, on an archive made before 0295', async () => {
      // 0295's CHECK refuses one left open. The rules: `archive-replaced-forfeits.test.ts`.
      const { inserted } = await restoreScoped();
      const named = (inserted.match_forfeits ?? []).filter((r) => r.replacement_registration_id);
      expect(named).toEqual([expect.objectContaining({ replaced_at: expect.any(String) })]);
    });

    it('takes a Swiss withdrawal of an archive made before 0243 as the organiser’s', async () => {
      // 0243's CHECK ties the kind to the round: the round alone is refused.
      const { inserted, registrationId } = await restoreScoped();
      expect(inserted.swiss_entrants).toEqual([
        expect.objectContaining({
          registration_id: registrationId,
          withdrawn_at_round: 2,
          withdrawn_by: 'hand',
        }),
      ]);
    });

    it('leaves an id with no counterpart in the archive alone', async () => {
      // Matches `mapFk`: a reference to something outside the archive survives
      // rather than becoming undefined. Passes pre-fix — a no-regression guard.
      const { swissRound } = await restoreScoped();
      const meta = swissRound['pairing_meta_json'] as Record<string, unknown>;
      expect(meta['generatedAt']).toBe('2026-01-01T00:00:00Z');
    });
  });

  /**
   * Anti-vacuity: a table the fixture has rows for must arrive in the archive.
   *
   * Without this, declaring a real table uncollected passes almost everything
   * here — the assertions that read it do `restored.find(...)?.['id']`, and an
   * empty array satisfies an `undefined` comparison just as well as a correct
   * one. Two of the tests below were vacuously green when `exchanges` was
   * collected as `[]`.
   *
   * Bounded by the fixture, deliberately: it can only speak for the tables
   * `teamSideRows()` provides, which is why the registry's own suite asserts the
   * shape of the rules rather than their effect.
   */
  it('carries every fixture table the registry says an event archive collects', async () => {
    const rows = teamSideRows();
    const { service } = makeService(rows);

    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'scoring',
    });

    // No exception for an `omit` rule: an EVENT archive is the whole event, so
    // every declared table is collected at that scope. Excusing `omit` here
    // would make this blind to the one mistake it exists to catch — which it
    // was, until declaring `exchanges` uncollected sailed straight past it.
    const empty = Object.keys(rows)
      .filter((table) => ARCHIVE_COLLECTED_TABLES.has(table))
      .filter((table) => {
        const key = TABLE_TO_ARCHIVE_KEY[table as never] as string;
        return ((archive.data as Record<string, unknown[]>)[key] ?? []).length === 0;
      })
      .sort();

    expect(
      empty,
      'the fixture has rows for these tables and the archive came back empty for them — ' +
        'their collect rule is wrong, and every assertion that reads them is now vacuous',
    ).toEqual([]);
  });

  /**
   * Sentinel sweep: after a restore, no value ANYWHERE in an inserted row may
   * equal an id belonging to the source event.
   *
   * The declarative gate in `archive.migration-coverage.test.ts` answers "did
   * anyone forget a COLUMN?" — it reads the schema, so it sees every column
   * that exists and none of what is inside one. This answers the question the
   * schema cannot: "did anyone add a KEY inside a JSON column that is already
   * declared?" It walks to any depth and needs nothing declared.
   *
   * Its limit is the mirror image, and worth stating rather than implying: it
   * only sees shapes `teamSideRows()` contains. A JSON key the fixture never
   * carries is invisible here too. Neither test is a guarantee on its own.
   */
  it('leaves no source id anywhere in a restored copy', async () => {
    const rows = teamSideRows();
    const sourceIds = new Set<string>();
    for (const table of Object.values(rows) as Array<Record<string, unknown>[]>) {
      for (const row of table) {
        if (typeof row['id'] === 'string') sourceIds.add(row['id']);
      }
    }
    // References to rows OUTSIDE the archive are not source ids by construction
    // — a global person, an org-level venue or plan, an auth user is never the
    // `id` of an archived row. They are asserted positively at the end rather
    // than subtracted here, so an over-eager "remap everything" is caught too.

    const { service, inserted } = makeService(rows);
    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'scoring',
    });
    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    const survivors: string[] = [];
    const walk = (node: unknown, trail: string): void => {
      if (typeof node === 'string') {
        if (sourceIds.has(node)) survivors.push(`${trail} = ${node}`);
        return;
      }
      if (Array.isArray(node)) {
        node.forEach((element, index) => walk(element, `${trail}[${index}]`));
        return;
      }
      if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) walk(value, `${trail}.${key}`);
      }
    };
    for (const [table, insertedRows] of Object.entries(inserted)) {
      // Archived tables only. The restore also writes an `audit_log` entry
      // whose payload names the source event ON PURPOSE — that row is the
      // record of where the copy came from, not part of the copy.
      if (!ARCHIVE_COLLECTED_TABLES.has(table)) continue;
      insertedRows.forEach((row, index) => walk(row, `${table}[${index}]`));
    }

    expect(
      survivors.sort(),
      `A restore must produce a SELF-CONTAINED copy. These values still name a ` +
        `row belonging to the archive's SOURCE event — nothing will complain, ` +
        `because those rows still exist, and the copy will quietly read another ` +
        `event's data:\n` +
        survivors.map((entry) => `  - ${entry}`).join('\n'),
    ).toEqual([]);

    // …and the sweep must not be so eager that a legitimate outside reference
    // gets rewritten into nothing.
    expect(inserted.event_referees?.[0]?.person_id, 'a global person passes through').toBe('gp-1');
    expect(inserted.event_venues?.[0]?.venue_id, 'an org-level venue passes through').toBe(
      'venue-1',
    );
  });

  it('remaps a team winner in both snapshots of a team forfeit', async () => {
    const { service, inserted } = makeService(teamSideRows());
    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'scoring',
    });
    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    const teamId = (source: string) =>
      inserted.teams?.find((team) => team['slug'] === source)?.['id'] as string;
    const forfeit = inserted.match_forfeits?.find((row) => row['reason'] === 'admin_correction');
    expect(teamId('team')).not.toBe('tm-1');
    expect(forfeit?.['previous_match_state']).toEqual({
      status: 'completed',
      winner_team_id: teamId('rivals'),
    });
    expect(forfeit?.['resulting_match_state']).toEqual({
      status: 'completed',
      winner_team_id: teamId('team'),
    });
  });

  /**
   * An event archive of structure only carries no Matches, so a duty on one would
   * name a bout of the source event. It keeps the Pool duty and drops the Match
   * duty; an archive with scores carries the Match and keeps both.
   */
  const dutyRows = () => {
    const rows = scopedRows();
    return {
      ...rows,
      pools: [{ id: 'pool-1', phase_id: 'ph-1' }],
      referee_assignments: [
        ...rows.referee_assignments,
        { id: 'ra-pool', event_id: 'event-1', person_id: 'gp-1', pool_id: 'pool-1' },
      ],
    };
  };

  it.each([
    ['structure', ['ra-pool']],
    ['scoring', ['ra-1', 'ra-pool']],
  ] as const)(
    'keeps in an event archive of %s only the duties on what it carries',
    async (include, ids) => {
      const { service } = makeService(dutyRows());

      const archive = await service.generateEventArchive('event-1', 'user-1', { include });

      expect(archive.data.refereeAssignments?.map((duty) => duty['id']).sort()).toEqual(ids);
    },
  );

  it('restores a structure archive with no duty naming a source Match', async () => {
    const { service, inserted } = makeService(dutyRows());
    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'structure',
    });

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    expect(inserted.referee_assignments?.map((duty) => duty.match_id ?? null)).toEqual([null]);
  });

  /**
   * A tournament restore inserted its tournament under a THIRD id.
   *
   * `restoreTournamentCopy` mints `restoredTournamentId`, points the id map at
   * it and rewrites the row to carry it — but `insertMappedTables` pre-seeds
   * every table's id map with a fresh UUID for any row id it has not seen, and
   * it had only seen the SOURCE id as a key. So the row was remapped again while
   * the children still pointed at `restoredTournamentId`, and every child insert
   * violated its foreign key. `restoreEventCopy` self-maps its new id for
   * exactly this reason; this path did not.
   *
   * Asserted as id consistency rather than as an error, because the mock does
   * not enforce foreign keys — which is precisely why this survived.
   */
  it('inserts the restored tournament under the id its children were given', async () => {
    const { service, inserted } = makeService(scopedRows());
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });

    const result = await service.restoreArchiveCopy(
      Buffer.from(JSON.stringify(archive)),
      'user-1',
      { targetEventId: 'event-1', confirmation: 'RESTORE MYCLASH ARCHIVE' },
    );

    const insertedTournamentId = inserted.tournaments?.[0]?.id;
    expect(insertedTournamentId, 'the row must carry the id the caller was handed').toBe(
      result.restoredTournamentId,
    );
    expect(
      inserted.registrations?.[0]?.tournament_id,
      'every child must point at the tournament that was actually inserted',
    ).toBe(insertedTournamentId);
    expect(inserted.phases?.[0]?.tournament_id).toBe(insertedTournamentId);
  });

  // An archive of a team Tournament made before 0290 can hold a double elimination phase.
  it('answers a kind trigger refusing a restored phase as the named 409', async () => {
    const { service } = makeService(scopedRows());
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });
    const db = (service as unknown as { supabase: { service: { from: Mock } } }).supabase.service;
    const read = db.from.getMockImplementation()!;
    db.from.mockImplementation((table: string) => {
      const chain = read(table);
      if (table !== 'phases') return chain;
      const error = { code: '23514', message: 'phase_fits_entrant_kind: t-1 is a team tournament' };
      chain.insert = vi.fn(() => ({ select: () => Promise.resolve({ data: null, error }) }));
      return chain;
    });

    const refusal = await service
      .restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
        targetEventId: 'event-1',
        confirmation: 'RESTORE MYCLASH ARCHIVE',
      })
      .catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toEqual({
      reason: 'team_tournament_not_supported',
      message: 'A team Tournament takes no double elimination and no Swiss phase yet.',
    });
  });

  it('refuses to restore a Tournament into an archived Event (ruling 222)', async () => {
    const rows = scopedRows();
    const { service, inserted } = makeService({
      ...rows,
      events: rows.events.map((event) => ({ ...event, status: 'archived' })),
    });
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });

    const refusal = await service
      .restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
        targetEventId: 'event-1',
        confirmation: 'RESTORE MYCLASH ARCHIVE',
      })
      .catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect((refusal as ForbiddenException).getResponse()).toEqual({
      message: 'This event is archived and read-only.',
      code: 'event_archived',
    });
    expect(inserted).toEqual({});
  });

  it('drops org-level references when restoring into a different org', async () => {
    const { service, inserted } = makeService({
      ...scopedRows(),
      referee_compensation_plans: [
        { id: 'plan-1', organization_id: 'org-1', built_in: false, public_visibility: false },
      ],
    });
    const archive = await service.generateEventArchive('event-1', 'user-1', { include: 'scoring' });

    const result = await service.restoreArchiveCopy(
      Buffer.from(JSON.stringify(archive)),
      'user-1',
      { targetOrganizationId: 'org-2', confirmation: 'RESTORE MYCLASH ARCHIVE' },
    );

    // event_venues reference the source org's venue → dropped
    expect(inserted.event_venues).toBeUndefined();
    // the source club's private plan is not the target's to use → dropped AND counted
    expect(inserted.referee_compensation_event_settings).toBeUndefined();
    expect(result.droppedCompensationPlans).toBe(1);
    // nullable org-level FKs are cleared rather than dropped
    expect(inserted.tournament_phase_venues?.[0]?.venue_id).toBeNull();
    expect(inserted.match_penalties?.[0]?.ruleset_id).toBeNull();
    expect(inserted.match_penalties?.[0]?.ruleset_entry_id).toBeNull();
    // Both found by making the column gate per-table. A venue_area belongs to a
    // venue owned by the source org, so lices.area_id leaks exactly as its
    // venue_id sibling does; workshops.venue_id is the default its sessions
    // pre-fill from, and the sessions cleared theirs while the parent did not.
    expect(inserted.lices?.[0]?.venue_id).toBeNull();
    expect(inserted.lices?.[0]?.area_id).toBeNull();
    expect(inserted.workshops?.[0]?.venue_id).toBeNull();
  });

  it('keeps a built-in compensation plan when restoring into a different org', async () => {
    const { service, inserted } = makeService({
      ...scopedRows(),
      referee_compensation_plans: [
        { id: 'plan-1', organization_id: null, built_in: true, public_visibility: false },
      ],
    });
    const archive = await service.generateEventArchive('event-1', 'user-1', { include: 'scoring' });

    const result = await service.restoreArchiveCopy(
      Buffer.from(JSON.stringify(archive)),
      'user-1',
      { targetOrganizationId: 'org-2', confirmation: 'RESTORE MYCLASH ARCHIVE' },
    );

    // Any club may use the built-in plan (ruling 69), so the pay settings come
    // along with the new Event and nothing is counted as dropped.
    expect(inserted.referee_compensation_event_settings?.[0]?.plan_id).toBe('plan-1');
    expect(inserted.referee_compensation_event_settings?.[0]?.event_id).toBe(
      inserted.events?.[0]?.id,
    );
    expect(result.droppedCompensationPlans).toBe(0);
  });

  /**
   * A tournament restored into a DIFFERENT event named the SOURCE event's
   * custom referee skills.
   *
   * `referee_skills` was collected in event scope only, so a tournament archive
   * carried none and `maps.refereeSkills` was empty — which made `remapSkillId`
   * a no-op and left `referee_assignments.role` and
   * `tournament_slot_allowed_skills.skill_id` pointing at another event's
   * catalogue. The FK is satisfied, because those rows still exist, so nothing
   * complained.
   *
   * Invisible to the sentinel sweep below because that only drives the EVENT
   * restore path. These two drive the tournament one, in both directions —
   * a different target event, and the source event itself.
   */
  const rowsWithSecondEvent = () => {
    const rows = scopedRows();
    return {
      ...rows,
      events: [
        ...rows.events,
        { id: 'event-2', organization_id: 'org-1', slug: 'other', name: 'Other', status: 'draft' },
      ],
    };
  };

  it('re-mints custom referee skills when a tournament lands in another event', async () => {
    const { service, inserted } = makeService(rowsWithSecondEvent());
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });

    expect(archive.data.refereeSkills, 'a tournament archive must carry them at all').toHaveLength(
      1,
    );

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetEventId: 'event-2',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    const newSkillId = inserted.referee_skills?.[0]?.id as string;
    expect(newSkillId, 'the skill is copied under a new id').not.toBe('skill-custom');
    expect(inserted.referee_skills?.[0]?.event_id, 'and re-parented').toBe('event-2');
    // role holds a referee_skills.id, so it must follow the copy.
    expect(inserted.referee_assignments?.[0]?.role).toBe(newSkillId);
    expect(inserted.referee_assignments?.[0]?.role).not.toBe('skill-custom');
  });

  it('reuses the existing skills when a tournament is restored into its own event', async () => {
    // The other direction. Copying them here would duplicate the event's whole
    // skill catalogue on every restore — the same reason persons are shared.
    const { service, inserted } = makeService(scopedRows());
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetEventId: 'event-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    expect(inserted.referee_skills, 'nothing re-inserted').toBeUndefined();
    expect(inserted.referee_assignments?.[0]?.role).toBe('skill-custom');
  });

  /**
   * A team's named member holds a seat and no Registration (`p-3`, the Captain of `tm-1`). The
   * tournament archive carries the member through the seat, and the copy in another event seats
   * the new event's Person, not the source one. The empty seat stays empty.
   */
  it("keeps a team's named member on a tournament copy sent to another event", async () => {
    const { service, inserted } = makeService(rowsWithSecondEvent());
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'structure',
    });
    expect(archive.data.persons?.map((person) => person['id'])).toContain('p-3');

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetEventId: 'event-2',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    const member = inserted.persons?.find((person) => person['given_name'] === 'E');
    expect(member).toMatchObject({ event_id: 'event-2', family_name: 'F' });
    expect(member?.['id'], 'under a new id').not.toBe('p-3');
    const team = inserted.teams?.[0];
    expect(team?.['id']).not.toBe('tm-1');
    const seatOf = (position: number) =>
      inserted.team_slots?.find((slot) => slot['position'] === position);
    expect(seatOf(1)).toMatchObject({
      team_id: team?.['id'],
      person_id: member?.['id'],
      is_captain: true,
    });
    expect(seatOf(2)?.['person_id'], 'the empty seat stays empty').toBeNull();
  });

  /**
   * A tournament restored into ANOTHER event kept the source event's Lice on
   * every bout: the Lices were dropped from the copy, and `lice_id` has no
   * fallback. Migration 0197 refuses that insert, after the tournament, its
   * phases and Pools are already written. The copy now recreates the Lices its
   * bouts use. `lice-unused` holds no bout and must stay behind.
   */
  const placedRows = (targetLices: Array<Record<string, unknown>> = []) => {
    const rows = rowsWithSecondEvent();
    return {
      ...rows,
      lices: [
        ...rows.lices,
        { id: 'lice-unused', event_id: 'event-1', name: 'Piste 2', sort_order: 1 },
        ...targetLices,
      ],
      matches: rows.matches.map((match) => ({ ...match, lice_id: 'lice-1' })),
    };
  };

  const restorePlaced = async (
    targetEventId: string,
    targetLices?: Array<Record<string, unknown>>,
  ) => {
    const { service, inserted } = makeService(placedRows(targetLices));
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });
    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetEventId,
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });
    return inserted;
  };

  it('recreates in another event the Lices its bouts use, and only those', async () => {
    const inserted = await restorePlaced('event-2');

    expect(inserted.lices, 'the unused Lice stays behind').toHaveLength(1);
    const [lice] = inserted.lices ?? [];
    expect(lice).toMatchObject({ event_id: 'event-2', name: 'Piste 1', sort_order: 0 });
    expect(lice?.id, 'under a new id').not.toBe('lice-1');
    expect(inserted.matches?.[0]?.lice_id, 'the bout moves onto the copy').toBe(lice?.id);
  });

  it.each([
    [['Piste 1'], 'Piste 1 (restored)'],
    [['Piste 1', 'Piste 1 (restored)'], 'Piste 1 (restored 2)'],
  ])('names the copy after the names the event already uses (%j)', async (names, expected) => {
    const targetLices = names.map((name, index) => ({
      id: `lice-there-${index}`,
      event_id: 'event-2',
      name,
      sort_order: 3 + index,
    }));

    const inserted = await restorePlaced('event-2', targetLices);

    // After the event's own Lices, so its grid keeps its order.
    expect(inserted.lices?.[0]).toMatchObject({ name: expected, sort_order: 3 + names.length });
  });

  it('recreates several Lices in their source order, after the event’s own', async () => {
    // Archived in the reverse of their sort order: the copies follow the source
    // order, not the order the archive lists them in.
    const rows = placedRows([
      { id: 'lice-there', event_id: 'event-2', name: 'Arena', sort_order: 4 },
    ]);
    const lices: Array<Record<string, unknown>> = [
      { id: 'lice-late', event_id: 'event-1', name: 'Piste 9', sort_order: 9 },
      ...rows.lices,
    ];
    const matches: Array<Record<string, unknown>> = [
      ...rows.matches,
      { ...rows.matches[0], id: 'm-2', lice_id: 'lice-late' },
    ];
    const { service, inserted } = makeService({ ...rows, lices, matches });
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetEventId: 'event-2',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    expect(inserted.lices?.map((lice) => lice.name)).toEqual(['Piste 1', 'Piste 9']);
    expect(inserted.lices?.map((lice) => lice.sort_order)).toEqual([5, 6]);
  });

  it("keeps the event's own Lices when a tournament is restored into its own event", async () => {
    const inserted = await restorePlaced('event-1');

    expect(inserted.lices, 'nothing recreated').toBeUndefined();
    expect(inserted.matches?.[0]?.lice_id).toBe('lice-1');
  });

  /**
   * A tournament archive carries only the persons its registrations and team slots
   * name: `p-2` is on the Event's roster and does not fight, so the file does not
   * hold them. `p-3` holds a team seat and no Registration, so the file holds them.
   * (A bout carries no referee since 0209: duties are referee_assignments rows.)
   */
  const rosterRows = () => {
    const rows = placedRows();
    return {
      ...rows,
      persons: [
        ...rows.persons,
        { id: 'p-2', event_id: 'event-1', given_name: 'C', family_name: 'D', email: 'c@d.e' },
      ],
      matches: [...rows.matches, { ...rows.matches[0], id: 'm-2' }],
    };
  };

  it('leaves no source id anywhere in a tournament copy sent to another event', async () => {
    // The sentinel sweep, on the path it never covered. Its bouts sit on a Lice
    // and the Event holds a person the file does not carry, so a source Lice or
    // person id left on the copy is a survivor too.
    const rows = rosterRows();
    const sourceIds = new Set<string>();
    for (const table of Object.values(rows) as Array<Record<string, unknown>[]>) {
      for (const row of table) {
        if (typeof row['id'] === 'string') sourceIds.add(row['id']);
      }
    }
    // The target event is not part of the archive; a copy pointing at it is the
    // whole point of restoring there.
    sourceIds.delete('event-2');

    const { service, inserted } = makeService(rows);
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });
    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetEventId: 'event-2',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    const survivors: string[] = [];
    const walk = (node: unknown, trail: string): void => {
      if (typeof node === 'string') {
        if (sourceIds.has(node)) survivors.push(`${trail} = ${node}`);
        return;
      }
      if (Array.isArray(node)) {
        node.forEach((element, index) => walk(element, `${trail}[${index}]`));
        return;
      }
      if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) walk(value, `${trail}.${key}`);
      }
    };
    for (const [table, insertedRows] of Object.entries(inserted)) {
      if (!ARCHIVE_COLLECTED_TABLES.has(table)) continue;
      insertedRows.forEach((row, index) => walk(row, `${table}[${index}]`));
    }

    expect(
      survivors.sort(),
      `A tournament restored into a different event must be self-contained too:\n` +
        survivors.map((entry) => `  - ${entry}`).join('\n'),
    ).toEqual([]);
  });

  /**
   * An archive this app wrote holds no reference to a record it does not
   * contain, in either scope or content. Pinned against the fixtures, so a
   * registry change that makes a genuine archive look damaged goes red here,
   * before an organiser meets the refusal. The structure archive matters: it
   * holds no Matches, so it must hold no duty on one either.
   */
  it.each([
    ['an event archive with scores', 'event', 'scoring'],
    ['an event archive of structure only', 'event', 'structure'],
    ['a tournament archive with scores', 'tournament', 'scoring'],
  ] as const)('finds nothing missing in %s', async (_label, scope, include) => {
    const { service } = makeService(scope === 'event' ? scopedRows() : placedRows());
    const archive =
      scope === 'event'
        ? await service.generateEventArchive('event-1', 'user-1', { include })
        : await service.generateTournamentArchive('t-1', 'user-1', { include });

    // The Match duty rides with its Match, so a scoring archive has one to check.
    expect(archive.data.refereeAssignments).toHaveLength(include === 'scoring' ? 1 : 0);
    expect(danglingReferences(archive)).toEqual([]);
  });

  /** A generated tournament archive whose bout was moved onto a Lice the file does not hold. */
  const archiveWithGhostLice = async () => {
    const { service, inserted } = makeService(placedRows());
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });
    archive.data.matches = archive.data.matches?.map((match) => ({
      ...match,
      lice_id: 'lice-ghost',
    }));
    return { service, inserted, buffer: Buffer.from(JSON.stringify(archive)) };
  };

  it('previews an archive naming a Lice it does not contain as not restorable', async () => {
    const { service, buffer } = await archiveWithGhostLice();

    const preview = await service.previewRestore(buffer, 'user-1');

    expect(preview.canRestore).toBe(false);
    expect(preview.warnings).toEqual([expect.stringContaining('matches.lice_id lice-ghost')]);
  });

  // `personPrivacy` left the archive with 0211 (ruling 132): the choices live on the global person.
  // An older file still carries it; the preview counted it under a label that no longer exists.
  it('previews an archive from before 0211 without the table it no longer knows', async () => {
    const { service } = makeService(placedRows());
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });
    const older = { ...archive, data: { ...archive.data, personPrivacy: [{ person_id: 'p-1' }] } };

    const preview = await service.previewRestore(Buffer.from(JSON.stringify(older)), 'user-1');

    expect(preview.counts).not.toHaveProperty('personPrivacy');
    expect(preview.counts).toHaveProperty('persons');
  });

  it.each(['event-1', 'event-2'])(
    'refuses to restore that archive into %s before writing anything',
    async (targetEventId) => {
      const { service, inserted, buffer } = await archiveWithGhostLice();

      const refusal = service.restoreArchiveCopy(buffer, 'user-1', {
        targetEventId,
        confirmation: 'RESTORE MYCLASH ARCHIVE',
      });

      // The class alone would let any other 400 stand in for this refusal.
      await expect(refusal).rejects.toBeInstanceOf(BadRequestException);
      await expect(refusal).rejects.toThrow('matches.lice_id lice-ghost');
      expect(inserted).toEqual({});
    },
  );

  it('refuses an event archive whose bar names a Tournament it does not contain', async () => {
    const { service, inserted } = makeService(scopedRows());
    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'structure',
    });
    archive.data.eventProgrammeBlocks = archive.data.eventProgrammeBlocks?.map((bar) => ({
      ...bar,
      competition_id: 't-elsewhere',
    }));

    await expect(
      service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
        targetOrganizationId: 'org-1',
        confirmation: 'RESTORE MYCLASH ARCHIVE',
      }),
    ).rejects.toThrow('event_programme_blocks.competition_id t-elsewhere');
    expect(inserted).toEqual({});
  });

  it('does not stack a second "(restored)" on a copy of a copy', async () => {
    const rows = placedRows([
      { id: 'lice-there', event_id: 'event-2', name: 'Piste 1 (restored)', sort_order: 3 },
    ]);
    rows.lices = rows.lices.map((lice) =>
      lice['id'] === 'lice-1' ? { ...lice, name: 'Piste 1 (restored)' } : lice,
    );
    const { service, inserted } = makeService(rows);
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'scoring',
    });

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetEventId: 'event-2',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    expect(inserted.lices?.[0]?.name).toBe('Piste 1 (restored 2)');
  });

  it('keeps org-level venue references when the copy stays in the same org', async () => {
    // The other half of the pair: nulling these unconditionally would strip a
    // same-org copy of venues that resolve perfectly well.
    const { service, inserted } = makeService(scopedRows());
    const archive = await service.generateEventArchive('event-1', 'user-1', { include: 'scoring' });

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    expect(inserted.lices?.[0]?.venue_id).toBe('venue-1');
    expect(inserted.lices?.[0]?.area_id).toBe('area-1');
    expect(inserted.workshops?.[0]?.venue_id).toBe('venue-1');
    expect(inserted.event_venues?.[0]?.venue_id).toBe('venue-1');
  });
});
