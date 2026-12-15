/**
 * A venue and a time block per pool round (migration 0314). Read from the migrations as one text;
 * the replay on Postgres 17 (`pnpm db:migrations:replay`) proves the old unique key is gone, which
 * only a real database can show.
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat } from './migration-sql';

const text = flat(allSql());

describe("a phase venue's round", () => {
  it('is 1 to 3, and 1 for a Swiss or a bracket venue', () => {
    expect(text).toContain(
      'alter table public.tournament_phase_venues add column if not exists round smallint not null default 1',
    );
    expect(text).toContain(
      'add constraint tournament_phase_venues_round_known check (' +
        "round between 1 and 3 and (phase_kind = 'pool' or round = 1))",
    );
  });

  it('keys one venue per Tournament, kind and round, the key of 0108 found and dropped by name', () => {
    expect(text).toContain(
      'add constraint tournament_phase_venues_one_per_round unique (tournament_id, phase_kind, round)',
    );
    expect(text).toContain("= array['phase_kind', 'tournament_id']");
    expect(text).toContain(
      "execute format('alter table public.tournament_phase_venues drop constraint %i', old_key)",
    );
  });
});

describe("a programme bar's round", () => {
  it('is 1 to 3 for a Pools bar, and 1 for any other bar', () => {
    expect(text).toContain(
      'add column if not exists competition_round smallint not null default 1',
    );
    expect(text).toContain(
      'add constraint event_programme_blocks_round_known check (competition_round between 1 and 3 ' +
        "and (competition_phase is not distinct from 'pool' or competition_round = 1))",
    );
  });
});
