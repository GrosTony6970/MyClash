import { describe, expect, it } from 'vitest';
import { computeLeagueFreshness, type LinkedTournamentChange } from './league-freshness';

const COMPUTED = '2026-08-01T12:00:00.000Z';
const BEFORE = '2026-07-30T09:00:00.000Z';
const AFTER = '2026-08-02T18:30:00.000Z';

function linked(overrides: Partial<LinkedTournamentChange> = {}): LinkedTournamentChange {
  return {
    ...{ tournamentId: 't-1', name: 'Longsword', canCount: true },
    ...{ computedAt: COMPUTED, settingsKey: 'now', lastChangedAt: BEFORE },
    ...overrides,
  };
}

const freshness = (
  linkedTournaments: LinkedTournamentChange[],
  finalizedAt: string | null = null,
) => computeLeagueFreshness({ finalizedAt, settingsKey: 'now', linkedTournaments });

describe('computeLeagueFreshness', () => {
  it('is fresh when every linked tournament last changed before its recompute', () => {
    const report = freshness([linked(), linked({ tournamentId: 't-2', name: 'Rapier' })]);
    expect(report.state).toBe('fresh');
    expect(report.staleTournamentNames).toEqual([]);
  });

  it('is stale, and names only the tournaments that moved', () => {
    const report = freshness([
      linked(),
      linked({ tournamentId: 't-2', name: 'Rapier', lastChangedAt: AFTER }),
      linked({ tournamentId: 't-3', name: 'Sabre', lastChangedAt: AFTER }),
    ]);
    expect(report.state).toBe('stale');
    expect(report.staleTournamentNames).toEqual(['Rapier', 'Sabre']);
  });

  it('is stale while one linked tournament was never counted, and names it', () => {
    // Longsword was scored when its Event completed. Rapier, of another Event, was linked, and
    // finished, before that: its last bout is older than the date the League was ranked at.
    const report = freshness([
      linked(),
      linked({ tournamentId: 't-2', name: 'Rapier', computedAt: null }),
    ]);
    expect(report).toEqual({
      ...{ state: 'stale', computedAt: COMPUTED, staleTournamentNames: ['Rapier'] },
      settingsChanged: false,
    });
  });

  it('measures each tournament against its own date, never against the newest one', () => {
    const report = freshness([
      linked({ computedAt: '2026-08-05T00:00:00Z' }),
      // It moved on 2 August, and was last read on the 1st.
      linked({ tournamentId: 't-2', name: 'Rapier', lastChangedAt: AFTER }),
    ]);
    expect(report.state).toBe('stale');
    expect(report.staleTournamentNames).toEqual(['Rapier']);
  });

  it('gives the date of the last recompute, whatever the order and the format of the dates', () => {
    const early = linked({ computedAt: '2026-08-01T12:00:00Z' });
    // Later than 12:00Z as an instant, and earlier as a string.
    const late = linked({ tournamentId: 't-2', computedAt: '2026-08-01T11:30:00-02:00' });
    const never = linked({ tournamentId: 't-3', computedAt: null });
    expect(freshness([early, late, never]).computedAt).toBe(late.computedAt);
    expect(freshness([never, late, early]).computedAt).toBe(late.computedAt);
  });

  it('reads a finalized season as frozen even when a linked tournament moved after it', () => {
    // recomputeForEvent skips a finalized league and recomputeLeagueRankings
    // refuses it, so there is no action behind a "stale" badge here.
    const report = freshness([linked({ lastChangedAt: AFTER })], '2026-08-03T00:00:00.000Z');
    expect(report).toEqual({
      ...{ state: 'frozen', computedAt: COMPUTED, staleTournamentNames: [] },
      settingsChanged: false,
    });
  });

  it('is never_computed when no linked tournament has ever been counted', () => {
    const report = freshness([
      linked({ computedAt: null }),
      linked({ tournamentId: 't-2', computedAt: null }),
    ]);
    expect(report).toEqual({
      ...{ state: 'never_computed', computedAt: null, staleTournamentNames: [] },
      settingsChanged: false,
    });
  });

  it('is fresh rather than never_computed with no linked tournaments', () => {
    // Nothing can contribute, so a recompute would do nothing — nagging for one
    // would be noise on every empty league.
    expect(freshness([]).state).toBe('fresh');
  });

  describe('a tournament that can give nothing: a draft, or a test or club event', () => {
    const draft = linked({ tournamentId: 't-2', name: 'Rapier', canCount: false });

    it('is left out: no recompute could count it, so the badge could never be cleared', () => {
      const never = { ...draft, computedAt: null, lastChangedAt: AFTER };
      expect(freshness([linked(), never]).state).toBe('fresh');
      // Alone, it reads as no tournament linked at all.
      expect(freshness([never])).toEqual(freshness([]));
    });

    it('is named while it has a date: its points are in the table until a recompute', () => {
      expect(freshness([linked(), draft])).toMatchObject({
        ...{ state: 'stale', staleTournamentNames: ['Rapier'] },
      });
    });
  });

  describe('the scoring settings', () => {
    it('is stale when they changed since a tournament was counted, naming none', () => {
      const report = freshness([linked(), linked({ tournamentId: 't-2', settingsKey: 'before' })]);
      expect(report).toMatchObject({
        ...{ state: 'stale', settingsChanged: true, staleTournamentNames: [] },
      });
    });

    it('says both when a tournament moved as well', () => {
      const report = freshness([linked({ settingsKey: 'before', lastChangedAt: AFTER })]);
      expect(report).toMatchObject({
        ...{ state: 'stale', settingsChanged: true, staleTournamentNames: ['Longsword'] },
      });
    });

    it('says nothing of them on a frozen season, or for a tournament never counted', () => {
      const before = linked({ settingsKey: 'before' });
      expect(freshness([before], AFTER)).toMatchObject({ state: 'frozen', settingsChanged: false });
      const never = linked({ tournamentId: 't-2', computedAt: null, settingsKey: 'before' });
      expect(freshness([linked(), never]).settingsChanged).toBe(false);
    });

    it('names a tournament counted by settings nobody wrote down', () => {
      expect(freshness([linked({ settingsKey: null })])).toMatchObject({
        ...{ state: 'stale', settingsChanged: false, staleTournamentNames: ['Longsword'] },
      });
    });
  });

  it('treats a tournament with no matches as unchanged', () => {
    expect(freshness([linked({ lastChangedAt: null })]).state).toBe('fresh');
  });

  it('treats an exactly-equal timestamp as unchanged', () => {
    // A recompute reads the very results it computes from, so a tie is the same
    // state. Calling it stale would leave a badge no recompute could clear.
    expect(freshness([linked({ lastChangedAt: COMPUTED })]).state).toBe('fresh');
  });

  it('compares instants, not strings, across differing timestamp formats', () => {
    // Postgres hands back '+00' offsets while computed_at may arrive as 'Z'.
    // A lexicographic comparison would call this stale forever.
    const report = freshness([
      linked({ computedAt: '2026-08-01T12:00:00Z', lastChangedAt: '2026-08-01 11:00:00+00' }),
    ]);
    expect(report.state).toBe('fresh');
  });
});
