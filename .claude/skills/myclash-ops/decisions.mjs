/**
 * The lines of the ops email's "Decisions" section (ops dashboard spec, slice 7, ruling 1615):
 *
 *   node .claude/skills/myclash-ops/decisions.mjs /tmp/myclash-ops
 *
 * It reads `waiting.json` of that folder, which the round wrote, and prints one to four lines that
 * the run copies as they are. A read that failed left no file: the line is "Not read.", never
 * "Nothing waits.". No network, no key. Exit 2: usage error.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { decisionLines, waitingPart } from './dashboard-waiting.mjs';

function answerOf(dir) {
  try {
    return JSON.parse(readFileSync(path.join(dir, 'waiting.json'), 'utf8'));
  } catch {
    return null;
  }
}

function main([dir]) {
  if (!dir) {
    console.error('usage: node decisions.mjs <dir>');
    return 2;
  }
  // The email has no link, so the console's address is not needed here.
  console.log(decisionLines(waitingPart(answerOf(dir), '')).join('\n'));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
