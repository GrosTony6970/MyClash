import assert from 'node:assert/strict';
import {
  createTranslator,
  defaultLocale,
  getMessages,
  messages,
  negotiateLocale,
  type Locale,
} from './index';
import { isSingular } from './runtime';
import { messages as publicSurface } from './surfaces/public';
import { messages as staffSurface } from './surfaces/staff';
import { rulesChange as enRulesChange } from './messages/en/rules-change';
import { rulesChange as frRulesChange } from './messages/fr/rules-change';

// The organiser site has no surface: a page loads its own groups of words, and
// scripts/lib/admin-word-routes.test.mjs holds that no word of it is lost (ruling 1085).

function collectKeys(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object') return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    collectKeys(child, prefix ? `${prefix}.${key}` : key),
  );
}

assert.equal(defaultLocale, 'en');
assert.equal(getMessages('en').app.name, 'MyClash');
assert.equal(getMessages('fr').app.name, 'MyClash');
assert.equal(getMessages('zz' as Locale).app.name, 'MyClash');

const t = createTranslator({
  greeting: {
    welcome: 'Welcome, {name}.',
  },
  known: 'Known',
});

assert.equal(t('greeting.welcome', { name: 'Tony' }), 'Welcome, Tony.');
assert.equal(t('missing.key'), '[missing.key]');
assert.deepEqual(collectKeys(messages.fr).sort(), collectKeys(messages.en).sort());

// --- the pad's own strings ---
// The scoring pad reads `pad`, so its surface carries it. The public site loads its surface on
// every page and never reads `pad`, so it does not ship it (scripts/check-bundle-budgets.mjs).
assert.deepEqual(staffSurface.en.pad, messages.en.pad);
assert.deepEqual(staffSurface.fr.pad, messages.fr.pad);
assert.equal('pad' in publicSurface.en, false);
assert.equal('pad' in publicSurface.fr, false);

// --- the programme's "Estimated" mark (S4, ruling 75) ---
// The organiser's programme and the public timetable both show it: it lives in `common`, and the
// public surface carries it.
assert.equal(publicSurface.en.common.programme.estimated, 'Estimated');
assert.equal(publicSurface.fr.common.programme.estimated, 'Estimé');
// The names of a block, given at display (ruling 85): both apps name blocks.
for (const locale of ['en', 'fr'] as const) {
  assert.deepEqual(
    publicSurface[locale].common.programme.blockNames,
    messages[locale].common.programme.blockNames,
  );
}

// --- the hall TV's team lines (slice 4b, call 29) ---
// The TV runs on the public site and in the organiser's popup. The key sweep resolves keys against
// the full dictionary only: a public surface left without `tv` would print `[tv.next]` with every
// other gate green. The pad shows nothing new (ruling 1250), so its surface does not ship the words.
assert.deepEqual(publicSurface.en.tv, messages.en.tv);
assert.deepEqual(publicSurface.fr.tv, messages.fr.tv);
assert.equal('tv' in staffSurface.en, false);
assert.equal('tv' in staffSurface.fr, false);

// --- the rules-change lines (common.rulesChange) ---
// Read in a browser only by web-admin (the refusal dialog). The public notice renders on the
// server, where `getServerT` reads `getMessages`. So the dictionary carries them, and the public
// and pad surfaces ship `common` without them (the bundle budgets).
for (const [locale, lines] of [
  ['en', enRulesChange],
  ['fr', frRulesChange],
] as const) {
  assert.deepEqual(getMessages(locale).common.rulesChange, lines);
  for (const surface of [publicSurface, staffSurface]) {
    assert.equal('rulesChange' in surface[locale].common, false);
    assert.deepEqual({ ...surface[locale].common, rulesChange: lines }, messages[locale].common);
  }
}

// --- negotiateLocale ---
// Cookie is an explicit choice and wins over the header.
assert.equal(negotiateLocale({ cookie: 'fr', acceptLanguage: 'en-US,en;q=0.9' }), 'fr');
assert.equal(negotiateLocale({ cookie: 'en', acceptLanguage: 'fr-FR' }), 'en');
assert.equal(negotiateLocale({ cookie: 'FR' }), 'fr'); // case-insensitive
// Unsupported/garbage cookie is ignored, falls through to the header.
assert.equal(negotiateLocale({ cookie: 'de', acceptLanguage: 'fr-FR,fr;q=0.9' }), 'fr');
assert.equal(negotiateLocale({ cookie: '', acceptLanguage: 'fr' }), 'fr');
// Accept-Language: primary subtag match, highest q wins, q=0 excluded.
assert.equal(negotiateLocale({ acceptLanguage: 'fr-CA,fr;q=0.8,en;q=0.5' }), 'fr');
assert.equal(negotiateLocale({ acceptLanguage: 'en-GB,en;q=0.9,fr;q=0.8' }), 'en');
assert.equal(negotiateLocale({ acceptLanguage: 'de,fr;q=0.7' }), 'fr'); // skip unsupported de
assert.equal(negotiateLocale({ acceptLanguage: 'fr;q=0,en;q=0.5' }), 'en'); // q=0 = unacceptable
// Nothing usable → defaultLocale.
assert.equal(negotiateLocale({}), defaultLocale);
assert.equal(negotiateLocale({ cookie: null, acceptLanguage: null }), defaultLocale);
assert.equal(negotiateLocale({ acceptLanguage: 'de,es;q=0.9' }), defaultLocale);

// --- isSingular: French writes "0 abonné", English "0 followers" ---
assert.deepEqual(
  [0, 1, 2].map((n) => isSingular('fr', n)),
  [true, true, false],
);
assert.deepEqual(
  [0, 1, 2].map((n) => isSingular('en', n)),
  [false, true, false],
);
