/**
 * ESLint over the API, in the process that `pnpm lint` starts with a larger heap
 * (`--max-old-space-size`). The typed rules hold about 3.8 GB here, and Node gives a program 4 GB by
 * itself: the `eslint` command ran out of memory from one run to the next. The arguments go through as
 * they are.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = dirname(createRequire(import.meta.url).resolve('eslint/package.json'));
await import(pathToFileURL(join(root, 'bin', 'eslint.js')).href);
