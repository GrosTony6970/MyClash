import { describe, expect, it } from 'vitest';
import { en, fr } from '@myclash/i18n';
import {
  isOutstanding,
  readinessFixHref,
  readinessLabelKey,
  readinessMark,
  readinessMessageKey,
  readinessSemantic,
  type ReadinessCheck,
  type ReadinessLevel,
} from './readiness-copy';

function check(overrides: Partial<ReadinessCheck> = {}): ReadinessCheck {
  return { key: 'pools', level: 'warn', tournamentId: 't1', ...overrides };
}

describe('readinessSemantic', () => {
  it.each([
    ['critical', 'danger'],
    ['warn', 'paused'],
    ['ok', 'done'],
    ['info', 'ready'],
  ])('maps %s onto the %s tone', (level, expected) => {
    expect(readinessSemantic(level as ReadinessLevel)).toBe(expected);
  });
});

describe('readinessMark', () => {
  const LEVELS: ReadinessLevel[] = ['ok', 'warn', 'critical', 'info'];

  it.each([
    ['ok', '✓', 'bg-success'],
    ['warn', '!', 'bg-warning'],
    ['critical', '✕', 'bg-danger'],
    ['info', 'i', 'bg-info'],
  ])('draws %s as %s on the solid %s token', (level, glyph, fill) => {
    const mark = readinessMark(level as ReadinessLevel);
    expect(mark.glyph).toBe(glyph);
    expect(mark.markClassName.split(' ')).toContain(fill);
  });

  it('gives every level its own glyph, so the level does not rest on colour', () => {
    expect(new Set(LEVELS.map((level) => readinessMark(level).glyph)).size).toBe(LEVELS.length);
  });

  it('never paints the mark with the pale chip palette', () => {
    // The bug: a 10 px dot in `bg-emerald-50 border-emerald-200` read as white, so a cleared
    // row and a row with work left looked the same.
    for (const level of LEVELS) {
      expect(readinessMark(level).markClassName).not.toMatch(/-(50|100|200)\b/);
    }
  });

  it('flags only a row with work left', () => {
    for (const level of LEVELS) {
      const flagged = readinessMark(level).rowClassName.includes('border-l-4');
      expect(flagged).toBe(isOutstanding(check({ level })));
    }
  });
});

describe('isOutstanding', () => {
  it('counts critical and warn as work left', () => {
    expect(isOutstanding(check({ level: 'critical' }))).toBe(true);
    expect(isOutstanding(check({ level: 'warn' }))).toBe(true);
  });

  it('does not count ok or info — an info row is never a task', () => {
    expect(isOutstanding(check({ level: 'ok' }))).toBe(false);
    expect(isOutstanding(check({ key: 'bracket', level: 'info' }))).toBe(false);
  });
});

describe('readinessFixHref', () => {
  const base = '/org/my-club/events/event-1';

  it.each([
    ['tournaments', `${base}/tournaments`],
    ['pistes', `${base}/schedule`],
    ['fighters', `${base}/persons`],
    ['teams', `${base}/teams`],
    ['teamRules', `${base}/teams`],
    ['pools', `${base}/pools`],
    ['poolReferees', `${base}/referees`],
    ['schedule', `${base}/schedule`],
    ['bracket', `${base}/bracket`],
  ])('sends %s to %s', (key, expected) => {
    expect(readinessFixHref(check({ key, tournamentId: null }), 'my-club', 'event-1')).toBe(
      expected,
    );
  });

  // Ruling 83: the row of no phase generated opens the page of the format's first part.
  it.each([
    ['pools', `${base}/pools?tournamentId=t-1`],
    ['swiss', `${base}/swiss?tournamentId=t-1`],
    ['bracket', `${base}/bracket?tournamentId=t-1`],
  ] as const)('no phase generated, first part %s: opens %s', (firstPart, expected) => {
    const row = check({ key: 'phases_generated', tournamentId: 't-1', firstPart });
    expect(readinessFixHref(row, 'my-club', 'event-1')).toBe(expected);
  });

  it('no phase generated, a damaged format (no first part): opens its Format tab', () => {
    const row = check({ key: 'phases_generated', tournamentId: 't-1' });
    expect(readinessFixHref(row, 'my-club', 'event-1')).toBe(
      `${base}/tournaments/t-1/settings#format`,
    );
  });

  // Slice 7a T12: the row of a team Tournament opens its own Teams list.
  it('sends teamRules to the Teams page of its Tournament', () => {
    expect(
      readinessFixHref(check({ key: 'teamRules', tournamentId: 'tt' }), 'my-club', 'event-1'),
    ).toBe(`${base}/teams?tournamentId=tt`);
  });

  it("opens the page on the check's own Tournament (O7)", () => {
    expect(readinessFixHref(check({ key: 'bracket' }), 'my-club', 'event-1')).toBe(
      `${base}/bracket?tournamentId=t1`,
    );
  });

  it('sends ruleset to that tournament’s settings', () => {
    expect(
      readinessFixHref(check({ key: 'ruleset', tournamentId: 't7' }), 'my-club', 'event-1'),
    ).toBe(`${base}/tournaments/t7/settings`);
  });

  it('has no destination for a ruleset check with no tournament', () => {
    expect(
      readinessFixHref(check({ key: 'ruleset', tournamentId: null }), 'my-club', 'event-1'),
    ).toBeNull();
  });

  it('returns null for an unknown key rather than a broken link', () => {
    expect(readinessFixHref(check({ key: 'somethingNew' }), 'my-club', 'event-1')).toBeNull();
  });

  it('covers every key the API can emit', () => {
    // Pinned against the server's check keys: a new rule that lands without a
    // route here would render a row with no way to act on it.
    //
    // Kept in sync BY HAND with event-readiness.ts, because the two live in
    // different packages and the frontend re-declares the check types rather
    // than importing them. `swissRounds` was missing from this list while
    // present in FIX_ROUTE, which is how a hole in the guard looks — the list
    // must name every key the server can emit, routed or not.
    const apiKeys = [
      'tournaments',
      'pistes',
      'ruleset',
      'fighters',
      'teams',
      'teamRules',
      'phases_generated',
      'pools',
      'poolReferees',
      'schedule',
      'bracket',
      'swissRounds',
      'rosterIdentity',
      'rosterClub',
      'rosterRatings',
    ];
    for (const key of apiKeys) {
      expect(readinessFixHref(check({ key }), 'my-club', 'event-1')).not.toBeNull();
    }
  });
});

describe('readiness i18n keys', () => {
  it('builds the label key from the check key alone', () => {
    expect(readinessLabelKey(check({ key: 'poolReferees' }))).toBe(
      'organizer.readiness.check.poolReferees.label',
    );
  });

  it('builds the message key per level, so one row reads differently when it clears', () => {
    expect(readinessMessageKey(check({ key: 'pools', level: 'warn' }))).toBe(
      'organizer.readiness.check.pools.warn',
    );
    expect(readinessMessageKey(check({ key: 'pools', level: 'ok' }))).toBe(
      'organizer.readiness.check.pools.ok',
    );
  });

  // S3: every Tournament has a format now, so the row of "no phase generated yet"
  // (`phases_generated`) must not say it has none.
  it('the row of no phase generated yet says what is missing, never "no format" (EN/FR)', () => {
    for (const messages of [en, fr]) {
      const { label, warn } = messages.organizer.readiness.check.phases_generated;
      expect(`${label} ${warn}`).not.toMatch(/format/i);
    }
  });
});
