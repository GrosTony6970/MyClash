/**
 * The public bracket's referee chips are read in pieces of bout ids, page after page by id, a
 * refusal a fault (closing review of slice 6b, part 2 M1): a bracket of 256 has 255 bouts, past
 * what one `.in()` list may hold, as its bouts read already says (`bouts-of-slots.ts`).
 *
 * These run the real EventsService over seeded tables, through the controller.
 */
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

const EVENT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const LYON = { id: 'team-lyon', name: 'Lyon Blades', color: 'teal', logo_url: null };
const NANTES = { id: 'team-nantes', name: 'Nantes Edge', color: 'amber', logo_url: null };
const ASSIGNMENTS = 'id, match_id, role, status, person_id';

const names = Array.from({ length: 201 }, (_, n) => String(n + 1).padStart(3, '0'));

const slotOf = (name: string, n: number) => ({
  id: `slot-${name}`,
  phase_id: 'phase-bracket',
  round: 1,
  position: n + 1,
  source_a_ref: null,
  source_b_ref: null,
  registration_a_id: null,
  registration_b_id: null,
  team_a: LYON,
  team_b: NANTES,
});

const boutOf = (name: string) => ({
  id: `m-${name}`,
  bracket_slot_id: `slot-${name}`,
  status: 'scheduled',
  match_number_label: name,
  red_score: 0,
  blue_score: 0,
  red_round_wins: 0,
  blue_round_wins: 0,
  current_round: 1,
  winner_registration_id: null,
  winner_team_id: null,
  lice_id: null,
  lices: null,
  match_rules: { ruleset_config: {} },
  phases: { type: 'single_elim' },
});

/** One chip per bout; the bout's own match-scoped duty of this Event. */
const dutyOf = (name: string) => ({
  id: `ra-${name}`,
  event_id: EVENT,
  scope_type: 'match',
  match_id: `m-${name}`,
  role: null,
  status: 'confirmed',
  person_id: null,
});

const EVENT_ROW = {
  id: EVENT,
  slug: 'open',
  status: 'published',
  organization_id: 'org-a',
  event_kind: 'standard',
  timezone: 'Europe/Paris',
};

const TOURNAMENT_ROW = {
  id: 'id-bracket',
  event_id: EVENT,
  slug: 'bracket',
  name: 'bracket',
  entrant_kind: 'team',
  status: 'running',
  weapon: 'longsword',
  ruleset_code: 'TF_v1',
  ruleset_version: '1',
  logo_url: null,
  color: null,
  scoring_config_json: null,
};

function build() {
  const db = mockSupabase({
    events: { rows: [EVENT_ROW] },
    tournaments: { rows: [TOURNAMENT_ROW] },
    custom_rulesets: { rows: [] },
    tournament_ruleset_repins: { rows: [] },
    registrations: { rows: [] },
    referee_assignments: { rows: names.map(dutyOf) as never[] },
    phases: {
      rows: [
        { id: 'phase-bracket', tournament_id: 'id-bracket', type: 'single_elim', config_json: {} },
      ],
    },
    pools: { rows: [] },
    bracket_slots: { rows: names.map(slotOf) as never[] },
    matches: { rows: names.map(boutOf) as never[] },
  });
  const orgs = new OrganizationsService(db as never);
  const events = new EventsService(db as never, orgs, {} as never, { has: () => false } as never);
  const controller = new EventsController(
    events,
    db as never,
    {} as never,
    {} as never,
    orgs,
    {} as never,
  );
  const ANON = {
    headers: {},
    cookies: {},
    identity: { kind: 'anonymous' },
    staffSession: null,
  } as never;
  const slots = async () =>
    (await controller.getPublicTournamentStandings('open', 'bracket', ANON)).bracketSlots;
  return { db, slots };
}

describe('the public bracket’s referee chips', () => {
  it('reads the duties of 201 bouts in two pieces of bout ids, page after page by id', async () => {
    const { db, slots } = build();

    const all = await slots();

    expect(all.map((slot) => slot.referees.length)).toEqual(Array(201).fill(1));
    const pieces = filtersFor(db.from, 'referee_assignments', 'in')
      .filter(([column]) => column === 'match_id')
      .map(([, piece]) => (piece as []).length);
    expect(pieces).toEqual([200, 200, 1, 1]);
    expect(selectsFor(db.from, 'referee_assignments')).toEqual(Array(4).fill(ASSIGNMENTS));
    expect(filtersFor(db.from, 'referee_assignments', 'eq')).toEqual(
      Array(4)
        .fill([
          ['event_id', EVENT],
          ['scope_type', 'match'],
        ])
        .flat(),
    );
    expect(
      filtersFor(db.from, 'referee_assignments', 'in').filter(([column]) => column === 'status'),
    ).toEqual(Array(4).fill(['status', ['assigned', 'confirmed', 'pending']]));
    expect(filtersFor(db.from, 'referee_assignments', 'order')).toEqual(Array(4).fill(['id']));
    expect(filtersFor(db.from, 'referee_assignments', 'gt')).toEqual([
      ['id', 'ra-200'],
      ['id', 'ra-201'],
    ]);
    expect(filtersFor(db.from, 'referee_assignments', 'limit')).toEqual(Array(4).fill([READ_PAGE]));
  });

  it('a failed read of the duties is a fault, never a bracket with no referees', async () => {
    const { db, slots } = build();
    const asked = failCall(db.from, {
      table: 'referee_assignments',
      verb: 'select',
      columns: ASSIGNMENTS,
    });

    await expect(slots()).rejects.toEqual(
      new OwnWordsError(lostOf('the read of referee_assignments')),
    );
    expect(asked()).toBe(true);
  });
});
