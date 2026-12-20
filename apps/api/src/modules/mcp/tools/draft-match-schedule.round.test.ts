import { beforeEach, describe, expect, it } from 'vitest';
import { draftMatchSchedule } from './draft-match-schedule';
import {
  bout,
  caller,
  createDraftFromAction,
  EVENT,
  harness,
  id,
  PHASE,
  PISTE_2,
  placeMatches,
  resetWorld,
  savedDraft,
  world,
} from './draft-tools.test-helper';

/**
 * A bout of a pool round prepared and not drawn yet has nobody in it, and Marie gives it a piste and a
 * time on Friday (slice S7). Its code is in the answer of `find_matches` with the Pool's name: round 2
 * of the Longsword Open starts at Pool 6, so its first bout is LSW-P6-M01.
 */
const ROUND_2 = id(60);
const NOBODY = id(70);

beforeEach(() => {
  resetWorld();
  world.tournamentColumns = { phases: [{ id: PHASE }, { id: ROUND_2 }] };
  world.matches = [
    ...world.matches,
    bout({
      id: NOBODY,
      phase_id: ROUND_2,
      pool_id: id(71),
      pools: { sort_order: 5 },
      match_number_label: 'M01',
      red_registration_id: null,
      blue_registration_id: null,
    }),
  ];
  createDraftFromAction.mockResolvedValue(savedDraft({ draftType: 'schedule_grid', readable: [] }));
});

describe('draft_match_schedule and a prepared round', () => {
  it('places a bout with nobody in it, by its code', async () => {
    const h = harness();
    await draftMatchSchedule(
      {
        event: 'fal-2026',
        tournament: 'longsword-open',
        placements: [{ match: 'LSW-P6-M01', piste: 'Piste 2', start: '2026-03-14 16:00' }],
      },
      caller,
      h.deps,
    );
    const placed = {
      matchId: NOBODY,
      liceId: PISTE_2,
      scheduledAt: '2026-03-14T15:00:00.000Z',
    };
    expect(createDraftFromAction.mock.calls[0]![2]).toEqual([
      { kind: 'schedule_match', ...placed },
    ]);
    // The placement owner checks it as any other bout, and writes nothing: the real owner's half is
    // `match-placement.empty-bout.test.ts`.
    expect(placeMatches).toHaveBeenCalledWith(EVENT, [placed], { checkOnly: true });
  });
});
