import assert from 'node:assert/strict';
import {
  createTranslator,
  defaultLocale,
  getMessages,
  messages,
  negotiateLocale,
  type Locale,
} from './index';
import { messages as adminSurface } from './surfaces/admin';
import { messages as publicSurface } from './surfaces/public';
import { messages as staffSurface } from './surfaces/staff';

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

// --- the hall TV's team lines (slice 4b, call 29) ---
// The TV runs on the public site and in the organiser's popup, so both surfaces carry `tv`. The key
// sweep resolves keys against the full dictionary only: a surface left without `tv` would print
// `[tv.next]` with every other gate green. The pad shows nothing new (ruling 1250), so its surface
// does not ship the words.
for (const surface of [publicSurface, adminSurface]) {
  assert.deepEqual(surface.en.tv, messages.en.tv);
  assert.deepEqual(surface.fr.tv, messages.fr.tv);
}
assert.equal('tv' in staffSurface.en, false);
assert.equal('tv' in staffSurface.fr, false);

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
