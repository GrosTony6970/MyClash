import { test, expect } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { createBracketTournament, FORMAT, ensureRoster } from './_bracket';

/**
 * What the schedule generator actually PROMISES (run with `E2E_SCHEDULE=1`).
 *
 * `04-schedule.spec.ts` asserts `matchesScheduled > 0` and nothing else — which
 * a generator that dumped every match onto one lice at the same instant would
 * satisfy. The real contract is in `match-scheduler.ts`'s own header:
 *
 *   2. For each unscheduled match, find the earliest Lice slot where:
 *      - Neither fighter is still in an earlier bout (nobody fights twice at once).
 *      - The Lice is available (previous match has ended).
 *
 * plus the Pool's break (ADR-018, operator ruling 2026-09-17): a Pool runs back
 * to back on its piste and pauses ONCE, after half its bouts, for the sheet's
 * `minRestMinutes`. There is no per-fighter rest any more — it went in
 * `1f7142816`, and this spec asserted it until then.
 *
 * Those are separate invariants — a lice never running two matches at once, a
 * fighter never being in two at once, and each Pool breaking exactly once in
 * its middle — checked against real generated rows. They are the difference
 * between a timetable and a list of times.
 *
 * IT BUILDS ITS OWN `event_kind: 'test'` EVENT. The shared throwaway event
 * accumulates other specs' tournaments, lices and blocks, and
 * `programme/generate` is event-wide — so an invariant checked there would be
 * measuring whatever `04`, `05` and `18` happened to leave behind. Here the
 * event contains exactly what this spec put in it.
 */
const SCHEDULE = ['1', 'true', 'yes'].includes((process.env.E2E_SCHEDULE ?? '').toLowerCase());

/** Sheet and block configuration. Every expectation below is derived from these. */
const LICE_COUNT = 2;
const POOL_COUNT = 2;
const MATCH_MINUTES = 5;
const MIN_REST_MINUTES = 20;
const BLOCK_START = '09:00';
const BLOCK_END = '18:00';

interface GridMatch {
  id: string;
  liceId: string | null;
  scheduledAt: string | null;
  durationMinutes: number;
  redRegistrationId: string;
  blueRegistrationId: string;
  poolId: string | null;
  /** The break the server lays after half the Pool's bouts; null outside a Pool. */
  poolRestMinutes: number | null;
}

/** A placed match, reduced to the interval arithmetic the invariants need. */
interface Placed {
  id: string;
  liceId: string;
  start: number;
  end: number;
  poolId: string | null;
  poolRestMinutes: number | null;
  fighters: string[];
}

test.describe('schedule', () => {
  test.skip(!SCHEDULE, 'set E2E_SCHEDULE=1 to hold the generator to its own contract');

  test('generate places matches without double-booking a lice or a fighter, and breaks each Pool once', async ({
    request,
  }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const { orgId } = runContext();
    const token = Date.now().toString(36);

    // ── An event containing nothing but this spec's work ──────────────────────
    const event = await api.json<{ id: string }>(
      await api.post(`organizations/${orgId}/events`, {
        data: {
          name: `E2E TEST (auto) schedule — ${token}`,
          slug: `e2e-schedule-${token}`,
          startDate: '2099-03-01',
          endDate: '2099-03-02',
          city: 'Testville',
          country: 'FR',
          eventKind: 'test',
        },
      }),
    );
    const eventId = event.id;

    // The generator picks the event's lices itself; the spec only has to make
    // sure exactly LICE_COUNT of them exist.
    for (let i = 1; i <= LICE_COUNT; i++) {
      await api.ok(await api.post(`events/${eventId}/lices`, { data: { name: `Piste ${i}` } }));
    }

    // 8 fighters over 2 pools of 4 → 6 matches per pool, and EVERY fighter
    // appears three times. That repetition is what makes "nobody fights twice
    // at once" observable at all, and six bouts give each Pool a middle to
    // break in.
    const fighters = await ensureRoster(
      api,
      eventId,
      Array.from({ length: 8 }, (_, i) => ({
        givenName: 'Sched',
        familyName: `F${String(i + 1).padStart(2, '0')}`,
      })),
    );
    const tournament = await createBracketTournament(api, eventId, {
      name: `Schedule Cup ${token}`,
      slug: `sched-${token}`,
      fighters,
      format: FORMAT.poolsSingle,
    });
    await api.ok(
      await api.post(`tournaments/${tournament.id}/generate-pools`, {
        data: { poolCount: POOL_COUNT },
      }),
    );

    // ── `suggest` proposes a day before anything is committed ─────────────────
    const suggestion = await api.json<{ blocks?: unknown[] }>(
      await api.post(`events/${eventId}/programme/suggest`, {
        data: {
          dayStartTime: BLOCK_START,
          dayEndTime: BLOCK_END,
          poolMatchDurationMinutes: MATCH_MINUTES,
          eliminationMatchDurationMinutes: MATCH_MINUTES,
          finalsMatchDurationMinutes: MATCH_MINUTES,
          matchGapSeconds: 0,
          minRestMinutes: MIN_REST_MINUTES,
          breakBetweenSessionsMinutes: 15,
          middayBreakStart: '12:00',
          middayBreakMinutes: 60,
          arrivalAndGearCheckMinutes: 60,
          refereeMeetingDurationMinutes: 15,
        },
      }),
    );
    expect(
      (suggestion.blocks ?? []).length,
      'suggest must propose a day, not an empty programme',
    ).toBeGreaterThan(0);

    // ── The sheet the day is generated from ───────────────────────────────────
    // A bout's length, the gap and the rest live on the Event's planner sheet,
    // not on the bar (ADR-018). Fields left out take the sheet's defaults.
    await api.ok(
      await api.put(`events/${eventId}/programme/config`, {
        data: {
          poolMatchDurationMinutes: MATCH_MINUTES,
          eliminationMatchDurationMinutes: MATCH_MINUTES,
          finalsMatchDurationMinutes: MATCH_MINUTES,
          matchGapSeconds: 0,
          minRestMinutes: MIN_REST_MINUTES,
        },
      }),
    );

    // ── The block this spec actually commits ──────────────────────────────────
    // `createBlock` answers `{ block }`, not the block itself.
    const { block } = await api.json<{ block: { id: string } }>(
      await api.post(`events/${eventId}/programme/blocks`, {
        data: {
          dayIndex: 0,
          blockType: 'competition',
          label: `Pools ${token}`,
          startTime: BLOCK_START,
          endTime: BLOCK_END,
          liceCount: LICE_COUNT,
          competitionId: tournament.id,
          competitionPhase: 'pool',
        },
      }),
    );
    // Guard the id itself. Without this, a wrong response shape turns every
    // block-addressed call below into `/blocks/undefined/...`, which the UUID
    // pipe rejects with its OWN 400 — and a bare `toBe(400)` would have called
    // that a pass. (It did, on the first run of this spec.)
    expect(block?.id, 'createBlock must return the block it created').toMatch(/^[0-9a-f-]{36}$/i);

    const generated = await api.json<{ matchesScheduled: number }>(
      await api.post(`events/${eventId}/programme/generate`, { data: {} }),
    );
    // 2 pools of 4 is 6 matches each — the count is knowable, not just positive.
    const expectedMatches = POOL_COUNT * 6;
    expect(generated.matchesScheduled, 'every pool match must be placed').toBe(expectedMatches);

    const placed = await readPlaced(api, eventId);
    expect(placed.length, 'the grid must show every generated match as placed').toBe(
      expectedMatches,
    );

    // ── Invariant 1: one lice runs one match at a time ────────────────────────
    for (const liceId of new Set(placed.map((p) => p.liceId))) {
      const onLice = placed.filter((p) => p.liceId === liceId).sort((a, b) => a.start - b.start);
      for (let i = 1; i < onLice.length; i++) {
        const previous = onLice[i - 1]!;
        const current = onLice[i]!;
        expect(
          current.start,
          `two matches overlap on one piste: ${previous.id} runs to ${iso(previous.end)} but ` +
            `${current.id} starts at ${iso(current.start)}`,
        ).toBeGreaterThanOrEqual(previous.end);
      }
    }

    // ── Invariant 2: nobody fights in two places at once ──────────────────────
    // The one that would ruin a real event: a fighter called to two pistes
    // simultaneously simply cannot answer both.
    for (const [fighter, bouts] of byFighter(placed)) {
      for (let i = 1; i < bouts.length; i++) {
        const previous = bouts[i - 1]!;
        const current = bouts[i]!;
        expect(
          current.start,
          `fighter ${fighter} is double-booked: ${previous.id} (${iso(previous.start)}–` +
            `${iso(previous.end)}) overlaps ${current.id} at ${iso(current.start)}`,
        ).toBeGreaterThanOrEqual(previous.end);
      }
    }

    // ── Invariant 3: each Pool breaks once, in its middle ─────────────────────
    // The sheet's gap is 0, so a Pool's queue runs back to back except for ONE
    // pause of the sheet's `minRestMinutes`, after half its bouts rounded down
    // (`boutsBeforeRest`): six bouts → idle minutes [0, 0, 20, 0, 0]. Built from
    // the constants above, so it stays true if they change. The grid names the
    // same break (`poolRestMinutes`), which is what the board draws.
    for (const poolId of new Set(placed.map((p) => p.poolId))) {
      if (!poolId) continue;
      const queue = placed.filter((p) => p.poolId === poolId).sort((a, b) => a.start - b.start);
      const breakAfter = Math.floor(queue.length / 2);
      const expectedGaps = queue
        .slice(1)
        .map((_, i) => (i + 1 === breakAfter ? MIN_REST_MINUTES : 0));
      const gaps = queue.slice(1).map((bout, i) => (bout.start - queue[i]!.end) / 60_000);
      expect(
        gaps,
        `pool ${poolId} must run back to back with one ${MIN_REST_MINUTES}-min break after ` +
          `bout ${breakAfter} of ${queue.length}`,
      ).toEqual(expectedGaps);
      expect(
        queue.map((p) => p.poolRestMinutes),
        `the grid must name pool ${poolId}'s break`,
      ).toEqual(queue.map(() => MIN_REST_MINUTES));
    }

    // ── Invariant 4: a pool stays on one piste ────────────────────────────────
    // `poolAffinity: 'strict'` is the default, and it is what lets an operator
    // point at a piste and say "pool 2 is over there".
    const licesPerPool = new Map<string, Set<string>>();
    for (const p of placed) {
      if (!p.poolId) continue;
      const set = licesPerPool.get(p.poolId) ?? new Set<string>();
      set.add(p.liceId);
      licesPerPool.set(p.poolId, set);
    }
    expect(licesPerPool.size, 'both pools must appear in the grid').toBe(POOL_COUNT);
    for (const [poolId, lices] of licesPerPool) {
      expect([...lices], `pool ${poolId} was split across pistes`).toHaveLength(1);
    }
    // …and the two pools did not both land on the SAME piste, which would make
    // the affinity assertion above vacuously true on a single-lice schedule.
    expect(
      new Set([...licesPerPool.values()].map((s) => [...s][0])).size,
      'the two pools must occupy different pistes — otherwise nothing was parallelised',
    ).toBe(POOL_COUNT);

    // ── Resize refuses a window that ends before it starts ────────────────────
    // The ONE validation resize performs (`timeToMin(end) <= timeToMin(start)`).
    // Overlap with a neighbouring block is deliberately NOT validated, so this
    // spec does not pretend it is.
    const badResize = await api.patch(`events/${eventId}/programme/blocks/${block.id}/resize`, {
      data: { newEndTime: '08:00' },
    });
    expect(
      badResize.status(),
      `a block cannot end before it starts: ${(await badResize.text()).slice(0, 200)}`,
    ).toBe(400);
    expect(await badResize.text()).toMatch(/must be after start/i);

    // A legal resize is accepted and stored.
    await api.ok(
      await api.patch(`events/${eventId}/programme/blocks/${block.id}/resize`, {
        data: { newEndTime: '17:00' },
      }),
    );
    expect((await readBlock(api, eventId, block.id)).endTime).toMatch(/^17:00/);

    // ── Move cascade-shifts the matches with the block ────────────────────────
    // The documented behaviour: every match at or after the block's OLD start
    // moves by the same Δ. If the bar moved and the matches did not, the grid
    // would show an empty block and matches floating outside it.
    const before = new Map(placed.map((p) => [p.id, p.start]));
    await api.ok(
      await api.patch(`events/${eventId}/programme/blocks/${block.id}/move`, {
        data: { newStartTime: '10:00' },
      }),
    );
    const shifted = await readPlaced(api, eventId);
    const deltaMs = 60 * 60_000;
    for (const match of shifted) {
      const was = before.get(match.id);
      expect(was, 'move must not lose a match').toBeDefined();
      expect(match.start - (was as number), `match ${match.id} did not follow its block`).toBe(
        deltaMs,
      );
    }

    // ── Deleting the block unschedules what was inside it ─────────────────────
    // Documented: matches inside the window return to the Unscheduled sidebar
    // rather than being orphaned at a time no block covers.
    await api.ok(await api.delete(`events/${eventId}/programme/blocks/${block.id}`));
    const after = await api.json<GridMatch[]>(await api.get(`events/${eventId}/schedule`));
    const stillPlaced = after.filter((m) => m.scheduledAt !== null || m.liceId !== null);
    expect(
      stillPlaced.map((m) => m.id),
      'deleting the block must return its matches to the unscheduled pile',
    ).toEqual([]);

    // ── Clean up: this event is disposable by construction ────────────────────
    if (process.env.E2E_CLEANUP) {
      await api.delete(`events/${eventId}`);
    } else {
      console.log(`[e2e] schedule event PRESERVED: ${eventId}`);
    }
  });
});

// ── Helpers ──────────────────────────────────────────────────────────────────

const iso = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/** Every placed match, as intervals. Throws if the grid is missing timings. */
async function readPlaced(api: Api, eventId: string): Promise<Placed[]> {
  const grid = await api.json<GridMatch[]>(await api.get(`events/${eventId}/schedule`));
  return grid
    .filter((m) => m.scheduledAt !== null && m.liceId !== null)
    .map((m) => {
      const start = new Date(m.scheduledAt as string).getTime();
      return {
        id: m.id,
        liceId: m.liceId as string,
        start,
        // The grid reports the duration the generator used; deriving the end
        // from it keeps the overlap arithmetic honest to what was planned.
        end: start + m.durationMinutes * 60_000,
        poolId: m.poolId,
        poolRestMinutes: m.poolRestMinutes,
        fighters: [m.redRegistrationId, m.blueRegistrationId].filter(Boolean),
      };
    });
}

/** registrationId → that fighter's bouts, in time order. */
function byFighter(placed: Placed[]): Map<string, Placed[]> {
  const out = new Map<string, Placed[]>();
  for (const match of placed) {
    for (const fighter of match.fighters) {
      out.set(fighter, [...(out.get(fighter) ?? []), match]);
    }
  }
  for (const bouts of out.values()) bouts.sort((a, b) => a.start - b.start);
  return out;
}

async function readBlock(
  api: Api,
  eventId: string,
  blockId: string,
): Promise<{ startTime: string; endTime: string }> {
  // `GET programme` answers a BARE ARRAY of blocks (createBlock, by contrast,
  // wraps its result in `{ block }` — the two shapes do not match).
  const blocks = await api.json<Array<{ id: string; startTime: string; endTime: string }>>(
    await api.get(`events/${eventId}/programme`),
  );
  const block = blocks.find((b) => b.id === blockId);
  expect(block, `block ${blockId} vanished from the programme`).toBeDefined();
  return block as { startTime: string; endTime: string };
}
