/**
 * The ops email's words about a strain of the server (ops dashboard spec, slice 8, rulings 1635, 1640):
 *
 *   node .claude/skills/myclash-ops/traffic-lines.mjs /tmp/myclash-ops
 *   node .claude/skills/myclash-ops/traffic-lines.mjs /tmp/myclash-ops traffic
 *
 * It reads `traffic.json` of that folder, which the round wrote. Each `problem: ` line goes in the
 * Problems section without that word, each one a problem of the run; `none` goes nowhere. `traffic` is for
 * a run that the 5-minute check started for a strain: then one that cannot be read is a problem too.
 *
 * Exit 0: no problem. 3: at least one. 2: usage error. No network, no key.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { trafficPart, trafficProblems } from './dashboard-traffic.mjs';

function read(dir) {
  try {
    return JSON.parse(readFileSync(path.join(dir, 'traffic.json'), 'utf8'));
  } catch {
    return null;
  }
}

function main([dir, word, ...rest]) {
  if (!dir || rest.length > 0 || (word !== undefined && word !== 'traffic')) {
    console.error('usage: node traffic-lines.mjs <dir> [traffic]');
    return 2;
  }
  const problems = trafficProblems(trafficPart(read(dir)), { woken: word === 'traffic' });
  console.log(problems.length ? problems.map((line) => `problem: ${line}`).join('\n') : 'none');
  return problems.length > 0 ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
