import { describe, expect, it } from 'vitest';
import { queriedTables } from '../../common/testing/supabase-chain';
import { EVENT, TOURNAMENT, door, req } from './public-teams.fixtures';

/**
 * An out team on the public teams list and on its page (slice 8; rulings 1341, 1343; Call 98).
 * Lyon is out: it stays on the list and its page answers, marked. The status rides the one roster
 * read, so both answer it from the reads of the base (`544bee918`): the same tables, as many
 * times, and no function.
 */

describe('the public teams list', () => {
  it("carries each team's out status, from the same reads as before", async () => {
    const { controller, db } = door({ lyonOutStatus: 'disqualified' });

    const teams = await controller.list(EVENT, TOURNAMENT, req());

    expect(teams.map((team) => [team.name, team.outStatus])).toEqual([
      ['Lyon', 'disqualified'],
      ['Nice', null],
      ['Paris', null],
    ]);
    // The gates, then the roster read's two pages.
    expect(queriedTables(db.from).sort()).toEqual(['events', 'teams', 'teams', 'tournaments']);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe('a team`s page', () => {
  it('carries the team`s out status, from the same reads as before', async () => {
    const { controller, db } = door({ lyonOutStatus: 'withdrawn' });

    const page = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(page.team.outStatus).toBe('withdrawn');
    // By table: one `teams` read (two pages), no new table.
    expect(queriedTables(db.from).sort()).toEqual([
      ...['event_instructors', 'event_instructors', 'event_referees', 'event_referees'],
      ...['events', 'events', 'exchanges', 'exchanges', 'global_persons'],
      ...[
        'match_penalties',
        'match_penalties',
        'match_score_corrections',
        'matches',
        'matches',
        'matches',
      ],
      ...['persons', 'persons', 'registrations', 'registrations'],
      ...['team_slots', 'team_slots', 'team_slots', 'team_slots'],
      ...['teams', 'teams', 'tournaments', 'tournaments'],
    ]);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('a team in carries null, never an absent key', async () => {
    const { controller } = door();

    const page = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(page.team).toHaveProperty('outStatus', null);
  });
});
