import { expect, test } from '@playwright/test';
import { normalizeMatchFormatConfig } from '../../../packages/rulesets/src/match-format';
import {
  buildScoringButtons,
  DEFAULT_TOURNAMENT_LOCK_CONFIG,
} from '../../../packages/types/src/scoring-config';
import { EVENT_ID, eventFixture, meFixture, ORG_SLUG } from '../../drag/schedule-grid.fixture';
import { shoot } from './_shoot';

/**
 * The guide's "The buttons of the pad" (`add-tournament.md`): the Scoring pad tab of a Tournament on
 * the ruleset `create-scoring-ruleset.md` builds, its buttons made by their owner. Nothing is saved.
 */
const ADMIN = 'http://localhost:3003';
const TOURNAMENT_ID = '99999999-9999-4999-8999-999999999999';
const ORG_ID = '77777777-7777-4777-8777-777777777777';

const { clean, afterblow } = buildScoringButtons({
  targets: [
    { name: 'Head', value: 3 },
    { name: 'Torso', value: 2 },
    { name: 'Limb', value: 1 },
  ],
  hasAfterblow: true,
  afterblowValuation: 'weighted',
  afterblowFixedValue: 1,
});
const scoring = {
  afterblowMode: 'full',
  // The nine afterblows make a long picture: the three that end on a limb say the same.
  buttons: { clean, afterblow: afterblow.filter((b) => b.defenderLabel === 'Limb') },
  display: { sideColors: { red: 'red', blue: 'blue' }, quickPenalties: [] },
};
const tf = { winBonus: 3, targetValues: { deepTarget: 2, shallowTarget: 1 } };
const matchFormat = normalizeMatchFormatConfig({});

const READS: Record<string, unknown> = {
  '/api/v1/me': meFixture,
  [`/api/v1/organizations/slug/${ORG_SLUG}`]: { id: ORG_ID, slug: ORG_SLUG, name: 'Test Org' },
  [`/api/v1/organizations/${ORG_ID}/events`]: [eventFixture],
  [`/api/v1/events/${EVENT_ID}`]: eventFixture,
  [`/api/v1/tournaments/${TOURNAMENT_ID}`]: {
    id: TOURNAMENT_ID,
    name: 'Longsword',
    slug: 'longsword',
    weapon: 'Longsword',
    color: null,
    status: 'draft',
    entrant_kind: 'individual',
    ruleset_code: 'club-rules',
    ruleset_version: '1.0.0',
    ruleset_is_system: false,
    ruleset_grammar: { hasAfterblow: true, hasMaxDoubles: true, hasPerBout: true },
    ruleset_config: {},
    scoring_config_json: scoring,
    lock_config_json: DEFAULT_TOURNAMENT_LOCK_CONFIG,
    penalty_ruleset_id: null,
    logo_url: null,
    viewer_may_edit: true,
    phase_types: ['pool'],
    bracket: null,
    effectiveRules: {
      matchFormat,
      tf,
      scoring,
      lock: DEFAULT_TOURNAMENT_LOCK_CONFIG,
      start: { matchFormat, tf, scoring, comparePerBout: false },
      comparePerBout: false,
    },
  },
  [`/api/v1/tournaments/${TOURNAMENT_ID}/ruleset-drift`]: { drifted: false },
  [`/api/v1/tournaments/${TOURNAMENT_ID}/penalty-ruleset`]: { penalty_ruleset_entries: [] },
  '/api/v1/public/feature-flags': {
    maintenanceBanner: { enabled: false, message: null, severity: null },
    realtimeDisabled: false,
    timeSimulation: { enabled: false, simulatedNowIso: null, anchorRealIso: null, mode: null },
    serverNowIso: new Date().toISOString(),
  },
};

test.use({ viewport: { width: 1500, height: 1500 }, deviceScaleFactor: 1.5 });

test('the buttons of the pad', async ({ page }) => {
  await page.context().addCookies([{ name: 'mc_locale', value: 'en', url: ADMIN }]);
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path in READS ? READS[path] : [] });
  });
  await page.goto(
    `${ADMIN}/org/${ORG_SLUG}/events/${EVENT_ID}/tournaments/${TOURNAMENT_ID}/settings#scoring-pad`,
  );
  const cleanList = page.getByRole('group', { name: 'Clean hit buttons' });
  const afterblowList = page.getByRole('group', { name: 'Afterblow buttons' });
  const sample = page.locator('aside').filter({ hasText: 'Fighter 1' });
  await expect(sample).toContainText('Head +3');
  await expect(sample).toContainText('Torso / Limb 2-1');
  await expect(cleanList.getByRole('textbox').first()).toHaveValue('Head');
  await shoot(page, '02-tournament-pad-buttons', cleanList, afterblowList, sample);
});
