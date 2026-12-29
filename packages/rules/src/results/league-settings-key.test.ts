import { describe, expect, it } from 'vitest';
import { FALLBACK_FFAMHE_2026, leagueSettingsKey } from './league-scoring';
import { DEFAULT_LEAGUE_SCORING_CONFIG, type LeagueScoringConfig } from './league-types';

const key = (over: Partial<LeagueScoringConfig> = {}) =>
  leagueSettingsKey({ ...DEFAULT_LEAGUE_SCORING_CONFIG, ...over });

describe('leagueSettingsKey: two settings that rank alike have one key', () => {
  it.each<[string, Partial<LeagueScoringConfig>]>([
    ['the points of a place', { customPointsByRank: { ...FALLBACK_FFAMHE_2026, 1: 20 } }],
    ['the order of the tie-breakers', { tieBreakers: ['medal_count', 'total_points'] }],
    ['how the tables are cut', { rankingDimensions: 'group' }],
    ['a system with no points table', { scoringSystem: 'gone_system' }],
  ])('%s makes another', (_, over) => {
    expect(key(over)).not.toBe(key());
  });

  it('pinning the version already in use, or writing the same table out, does not', () => {
    const customPointsByRank = { ...FALLBACK_FFAMHE_2026 };
    expect(key({ customPointsByRank })).toBe(key());
    expect(key({ scoringSystem: 'ffamhe_tf_2026@1.0.0', customPointsByRank })).toBe(key());
    // A place worth nothing, said or not.
    expect(key({ customPointsByRank: { ...customPointsByRank, 17: 0 } })).toBe(key());
  });
});
