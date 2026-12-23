#!/usr/bin/env node
/**
 * Writes `packages/i18n/src/surfaces/admin-routes.ts`: which groups of words each page of web-admin
 * needs (`scripts/lib/admin-word-routes.mjs` says how it is read). Run it as `pnpm i18n:routes`
 * when a page names a word of a group it did not name before, or when a page is added, moved or
 * deleted. `pnpm test:scripts` turns red when the file is out of date. Build `packages/i18n` after.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import prettier from 'prettier';

import { messages } from '../packages/i18n/src/index.ts';
import { adminWordRoutes, leafKeys } from './lib/admin-word-routes.mjs';

const root = process.cwd();
const target = join(root, 'packages', 'i18n', 'src', 'surfaces', 'admin-routes.ts');

const { core, routes } = adminWordRoutes({
  appRoot: join(root, 'apps', 'web-admin'),
  packagesRoot: join(root, 'packages'),
  keys: leafKeys(messages.en),
});

const listOf = (groups) => JSON.stringify([...groups.keys()].sort().join(' '));
const byRoute = [...routes].sort(([a], [b]) => (a < b ? -1 : 1));
const source = `// Written by \`pnpm i18n:routes\` (scripts/write-admin-word-routes.mjs). Do not edit by hand.
// Each list of groups is one string, so that a page is one line here and two sessions that change
// two pages do not meet.

/** The groups of words every page of the organiser site loads. */
export const ADMIN_CORE_WORDS = ${listOf(core)};

/** The groups each page loads on top of them, by route. */
export const ADMIN_ROUTE_WORDS: Readonly<Record<string, string>> = {
${byRoute.map(([route, groups]) => `${JSON.stringify(route)}: ${listOf(groups)},`).join('\n')}
};
`;

const options = await prettier.resolveConfig(target);
writeFileSync(target, await prettier.format(source, { ...options, filepath: target }));
console.log(`${target}: ${routes.size} pages, ${core.size} groups on every page.`);
