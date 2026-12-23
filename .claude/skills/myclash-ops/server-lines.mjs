/**
 * The ops email's words about the server (ops dashboard spec, slice 9, rulings 1623-1632):
 *
 *   node .claude/skills/myclash-ops/server-lines.mjs /tmp/myclash-ops
 *   node .claude/skills/myclash-ops/server-lines.mjs /tmp/myclash-ops sign-in
 *
 * It reads `server.json` and `runtime-health.json` of that folder, which the round wrote. A line that
 * starts with `problem: ` goes in the Problems section without that word, each one a problem of the
 * run; every other line goes in the Server section as it is. `sign-in` is for a run that the 5-minute
 * check started for a sign-in: then one that cannot be read is a problem too.
 *
 * Exit 0: no problem. 3: at least one. 2: usage error. No network, no key.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { serverLines, serverPart } from './dashboard-server.mjs';

function read(dir, name) {
  try {
    return JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
  } catch {
    return null;
  }
}

function main([dir, word, ...rest]) {
  if (!dir || rest.length > 0 || (word !== undefined && word !== 'sign-in')) {
    console.error('usage: node server-lines.mjs <dir> [sign-in]');
    return 2;
  }
  const part = serverPart(read(dir, 'server.json'), read(dir, 'runtime-health.json')?.disk?.status);
  const { problems, lines } = serverLines(part, { woken: word === 'sign-in' });
  console.log([...problems.map((line) => `problem: ${line}`), ...lines].join('\n'));
  return problems.length > 0 ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
