import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { METRICS_FLAGS, traefikMetricsFindings } from './traefik-metrics-review.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The traefik block of the prod compose file, up to the next service. */
function traefikBlock() {
  const compose = readFileSync(join(REPO, 'infra/docker-compose.prod.yml'), 'utf8');
  const start = compose.indexOf('\n  traefik:\n');
  assert.notEqual(start, -1, 'no traefik service');
  const next = compose.slice(start + 1).search(/\n {2}[a-z][a-z-]*:\n/u);
  return compose.slice(start + 1, start + 1 + next);
}

test('production’s Traefik counts, and shows the counts to nobody outside', () => {
  const block = traefikBlock();
  assert.deepEqual(traefikMetricsFindings(block), []);
  const broken = (from, to) => {
    assert.equal(block.split(from).length, 2, from);
    return traefikMetricsFindings(block.replace(from, to)).length;
  };
  for (const flag of METRICS_FLAGS) assert.equal(broken(`- ${flag}\n`, ''), 1, flag);
  assert.equal(broken("- '443:443'\n", "- '443:443'\n      - '8080:8080'\n"), 1);
  assert.equal(broken("- '443:443'\n", "- '443:443'\n      - 127.0.0.1:9000:8080\n"), 1);
  assert.equal(broken('- --ping=true\n', '- --ping=true\n      - --api.insecure=true\n'), 1);
});
