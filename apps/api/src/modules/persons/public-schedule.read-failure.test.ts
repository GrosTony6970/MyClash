import { describe, expect, it, vi } from 'vitest';
import { q } from './public-schedule.fixtures';
import { PublicScheduleService } from './public-schedule.service';

/**
 * Ruling 1138, the rule of 461: a failed read fails the person's schedule. Read as "no entries" or
 * "no bouts", her day showed free, on her own schedule, her public page and "Next up".
 */
const FAILED = { data: null, error: { message: 'boom' } };

/**
 * Every table answers as for a fighter entered once with no bout, unless `answer` gives the read
 * of a table its own answer.
 */
function serviceOver(answer: (table: string) => unknown) {
  const answers: Record<string, unknown> = {
    persons: { data: { global_person_id: null }, error: null },
    registrations: { data: [{ id: 'r-1', tournament_id: 't-1' }], error: null },
  };
  const from = vi.fn((table: string) =>
    q(answer(table) ?? answers[table] ?? { data: [], error: null }),
  );
  const privacy = { canSeeWorkshops: vi.fn(async () => false) };
  return new PublicScheduleService({ service: { from } } as never, privacy as never, {} as never);
}

/** Every table answers, except `failing`, which errors. */
const serviceWith = (failing: string) =>
  serviceOver((table) => (table === failing ? FAILED : undefined));

/** Her published Pool bout, her Registration r-1 against r-2. */
const BOUT_AGAINST_R2 = {
  id: 'm-1',
  match_number_label: 'M1',
  status: 'scheduled',
  scheduled_at: '2027-05-22T09:00:00Z',
  phase_id: 'phase-1',
  pool_id: null,
  lice_id: null,
  planned_duration_override_minutes: null,
  red_score: 0,
  blue_score: 0,
  winner_registration_id: null,
  winner_team_id: null,
  end_reason: null,
  match_rules: { ruleset_config: {} },
  red_registration_id: 'r-1',
  blue_registration_id: 'r-2',
  red_team_id: null,
  blue_team_id: null,
  red_team: null,
  blue_team: null,
  pools: null,
  lices: null,
  bracket_slots: null,
  swiss_rounds: null,
  phases: {
    type: 'pool',
    config_json: null,
    tournaments: { id: 't-1', name: 'Open', scoring_config_json: null, status: 'published' },
  },
};

describe('PublicScheduleService.getSchedule — a failed read fails the schedule (ruling 1138)', () => {
  it('keeps the schedule when only the time zone of the Event was not read', async () => {
    const schedule = await serviceWith('events').getSchedule('e-1', 'p-1', null);
    expect(schedule.matches).toEqual([]);
  });

  it.each([
    ['registrations', 'The entries of person p-1 could not be read: boom'],
    ['matches', 'The bouts of person p-1 could not be read: boom'],
  ])('a failed %s read throws, never answers an empty schedule', async (table, message) => {
    await expect(serviceWith(table).getSchedule('e-1', 'p-1', null)).rejects.toThrow(message);
  });

  // Read as "no seat", a member's team Matches would vanish and her day would show free.
  it('a failed read of her team seats throws, never answers an empty schedule', async () => {
    const read = serviceWith('team_slots').getSchedule('e-1', 'p-1', null);
    // Named like its two siblings, so the log says whose schedule failed.
    await expect(read).rejects.toThrow(
      /^The team seats and bouts of person p-1 could not be read: .*boom/,
    );
  });

  it('answers when every read answers', async () => {
    const schedule = await serviceWith('none').getSchedule('e-1', 'p-1', null);
    expect(schedule.matches).toEqual([]);
  });

  // Read as "no duty", her day showed free and "Next up" never said it was partial.
  it('a failed read of her referee duties throws, never answers a free day', async () => {
    const service = serviceOver((table) =>
      table === 'persons'
        ? { data: { global_person_id: 'gp-1' }, error: null }
        : table === 'referee_assignments'
          ? FAILED
          : undefined,
    );
    await expect(service.getSchedule('e-1', 'p-1', null)).rejects.toThrow(
      'The referee duties of person p-1 could not be read for event e-1: boom',
    );
  });

  // Read as "no names", every opponent of her bouts showed as unknown.
  it('a failed read of her opponents’ names throws, never answers unknown opponents', async () => {
    let registrationReads = 0;
    const service = serviceOver((table) => {
      if (table === 'matches') return { data: [BOUT_AGAINST_R2], error: null };
      if (table === 'registrations' && ++registrationReads === 2) return FAILED;
      return undefined;
    });
    await expect(service.getSchedule('e-1', 'p-1', null)).rejects.toThrow(
      'The opponents of person p-1 could not be read: boom',
    );
    expect(registrationReads).toBe(2);
  });
});
