/**
 * The ops dashboard's page as the type runs it, for its tests (page redesign, 2026-12-16; slice 3b
 * moved it here so two test files share one copy): the page's script runs in jsdom over a snapshot
 * built from the fixture, with a fake `dash` that serves the datasets and the calcs and runs each
 * drawing of the open page, as the type does. The map's drawing needs d3, which this harness does
 * not load: its own drawing fails, every other drawing of the page still runs.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildSnapshot } from '../../.claude/skills/myclash-ops/dashboard-snapshot.mjs';
import { GATES } from './ops-activity-fixture.mjs';

export const DIR = '.claude/skills/myclash-ops/dashboard';
export const HTML = readFileSync(`${DIR}/index.html`, 'utf8');
const CODE = HTML.slice(HTML.indexOf('<script>\n') + 9, HTML.lastIndexOf('</script>'));
const { about: _about, ...FIXTURE } = JSON.parse(
  readFileSync('scripts/fixtures/ops-dashboard-round.json', 'utf8'),
);
/** The fixture's round with sizes in real bytes, so a figure in GB or MB reads more than 0. */
export const ROUND = structuredClone(FIXTURE);
ROUND['host.json'].memoryTotalBytes = 8_134_717_440;
Object.assign(ROUND['runtime-health.json'].disk, {
  sizeBytes: 79_048_540_160,
  availBytes: 24_604_164_096,
});
ROUND['runtime-health.json'].database.databaseSizeBytes = 54_586_515;
/** The round with `change(round)` applied to a copy. */
export const roundWith = (change) => {
  const round = structuredClone(ROUND);
  change(round);
  return round;
};
export const TOPOLOGY = JSON.parse(readFileSync(`${DIR}/topology.json`, 'utf8'));
export const snapshotOf = (round, options = {}) =>
  buildSnapshot(round, {
    type: 'daily',
    subject: 'MyClash ops · daily · 1 problem',
    builtAt: '2026-12-15T05:10:00Z',
    behindMain: 3,
    logServices: ['api', 'worker'],
    restartable: new Set(['worker']),
    topology: TOPOLOGY,
    checksAt: () => GATES,
    ...options,
  });
export const SNAPSHOT = snapshotOf(ROUND);
export const CVE = {
  schema: 1,
  builtAt: '2026-12-14T05:40:00Z',
  model: 'm',
  commit: 'a'.repeat(40),
  toHandle: 1,
  setAside: 1,
  entries: [
    {
      kind: 'component',
      component: 'Traefik',
      version: 'v3',
      id: 'CVE-1',
      severity: 'critical',
      decision: 'to handle',
      exposed: true,
      link: 'https://osv.dev/1',
    },
    {
      kind: 'component',
      component: 'Redis',
      version: '8',
      id: 'CVE-2',
      severity: 'low',
      decision: 'set aside',
      reason: 'r',
      exposed: false,
      link: 'https://osv.dev/2',
    },
  ],
  components: [],
  skipped: [],
};

/**
 * A fake `dash` on `window`: it serves `datasets` and the calcs over them, and runs the open page's
 * drawings. A dataset given as an Error failed to load: it, and each calc above it, reads
 * `status: 'error'`.
 */
function fakeDash(window, datasets) {
  const calcs = new Map();
  const draws = new Map();
  const errors = [];
  const value = (id) => {
    if (!(id in datasets)) return calcs.get(id).fn(...calcs.get(id).inputs.map(value));
    if (datasets[id] instanceof Error) throw datasets[id];
    return datasets[id];
  };
  const data = (id) => {
    try {
      return { status: 'ok', data: value(id) ?? [] };
    } catch (error) {
      return { status: 'error', data: [], message: error.message };
    }
  };
  /**
   * Each drawing of that name on the open page, as the type runs it; a throw is kept. The type
   * never calls a drawing inside another (its `one-writer.md`), so neither does this.
   */
  const redraw = (name) => {
    for (const el of window.document.querySelectorAll(`[data-draw="${name}"]`)) {
      if (el.closest('[hidden]') || el.parentElement?.closest('[data-draw]')) continue;
      try {
        draws.get(name)(el);
      } catch (error) {
        errors.push(`${name}: ${error.message}`);
      }
    }
  };
  window.dash = {
    colors: ['var(--series-0)'],
    calc: (id, spec) => calcs.set(id, spec),
    // `dash.draw(name)` alone runs that drawing again, as the type does.
    draw: (name, fn) => (fn ? draws.set(name, fn) : redraw(name)),
    data,
    onData: (fn) => fn(),
    setLink: () => {},
    params: () => ({}),
  };
  return { calcs, draws, errors, data, redraw };
}

/**
 * The page at `#hash`, its script run and the open page's drawings drawn, over `datasets` (see
 * `fakeDash`). `links` stands for the store's own `links.js` (`window.mcLinks`), which the repo
 * does not hold.
 */
export function open(
  hash = 'overview',
  datasets = { snapshot: SNAPSHOT, cve: CVE },
  { links } = {},
) {
  const body = HTML.replace(/<script[\s\S]*<\/script>/u, '');
  const { window } = new JSDOM(`<div id="dash-root">${body}</div>`, {
    url: `https://dash.test/#${hash}`,
    runScripts: 'outside-only',
  });
  const { calcs, draws, errors, data, redraw } = fakeDash(window, datasets);
  window.d3 = {};
  // jsdom has no frames: a callback waits until the test runs `frame()`.
  const frames = [];
  window.requestAnimationFrame = (fn) => frames.push(fn);
  const frame = () => frames.splice(0).forEach((fn) => fn());
  if (links) window.mcLinks = links;
  window.eval(CODE);
  for (const name of new Set(
    [...window.document.querySelectorAll('[data-draw]')].map((el) => el.dataset.draw),
  )) {
    redraw(name);
  }
  const $ = (selector) => window.document.querySelector(selector);
  return { window, document: window.document, $, calcs, draws, errors, data, redraw, frame };
}
export const text = (el) => el?.textContent.replace(/\s+/gu, ' ').trim();
