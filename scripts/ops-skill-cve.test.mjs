/**
 * `cve-watch.mjs` of the CVE watch skill (ops dashboard spec, slice 2; rulings 1017, 1022, 1023):
 * which components the Monday run looks up and whether each faces the Internet, the check that
 * refuses a finding with no source, and the decision of each row. The npm audit is
 * `ops-skill-cve-npm.test.mjs`; the repo pins (the versions keys, the real topology, the skill, the
 * page) are `ops-skill-cve-run.test.mjs`.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCve, lookupComponents } from '../.claude/skills/myclash-cve-watch/cve-watch.mjs';

const RUNNING = 'c'.repeat(40);
const TOPOLOGY = {
  boxes: [
    { id: 'traefik', kind: 'service', label: 'Traefik', x: 1, y: 0, versionKey: 'traefik' },
    { id: 'supabase-auth', kind: 'service', label: 'Auth', x: 2, y: 0, versionKey: 'supabaseAuth' },
    { id: 'db', kind: 'service', label: 'Database', x: 3, y: 0, versionKey: 'postgres' },
    { id: 'redis', kind: 'service', label: 'Redis', x: 3, y: 1, versionKey: 'redis' },
  ],
  links: [
    { from: 'traefik', to: 'supabase-auth', label: 'routes /auth/v1' },
    { from: 'supabase-auth', to: 'db', label: 'SQL' },
  ],
};
const row = (group, key, label, version) => ({ group, key, label, version, status: 'ok' });
const SNAPSHOT = {
  deploy: { read: 'ok', runningCommit: RUNNING },
  versions: {
    read: 'ok',
    rows: [
      row('app', 'myclash', 'MyClash app', 'v0.0.0'),
      row('framework', 'next', 'Next.js', '16.4.6'),
      row('framework', 'node', 'Node.js', 'v26.13.1'),
      row('framework', 'pnpm', 'pnpm', 'pnpm@12.16.1'),
      row('infrastructure', 'traefik', 'Traefik', 'v3.7.10'),
      row('infrastructure', 'postgres', 'Supabase Postgres', '17.6.1.160'),
      row('infrastructure', 'redis', 'Redis', '8-alpine3.23'),
      row('infrastructure', 'supabaseAuth', 'Supabase Auth', 'v2.198.0'),
      row('infrastructure', 'supabaseNew', 'Supabase New', 'v1.0.0'),
      row('containers', 'api', 'API container', 'v0.0.0 (cccccccc)'),
    ],
  },
  host: {
    read: 'ok',
    os: 'Debian GNU/Linux 13 (trixie)',
    osVersion: '13',
    kernel: '6.12.95',
    docker: '29.3.0',
  },
};

describe('lookupComponents', () => {
  const { lookup, skipped } = lookupComponents(SNAPSHOT, TOPOLOGY);
  const byName = Object.fromEntries(lookup.map((c) => [c.component, c]));

  it('looks up the stack and the host, and says why it skips the rest', () => {
    assert.deepEqual(Object.keys(byName), [
      'Node.js',
      'Traefik',
      'Supabase Postgres',
      'Redis',
      'Supabase Auth',
      'Supabase New',
      'Debian GNU/Linux 13 (trixie)',
      'Linux kernel',
      'Docker',
    ]);
    assert.deepEqual(skipped, [
      {
        component: 'MyClash app',
        version: 'v0.0.0',
        reason: 'our code: the npm audit covers its packages',
      },
      {
        component: 'Next.js',
        version: '16.4.6',
        reason: 'an npm package: the npm audit covers it',
      },
      {
        component: 'pnpm',
        version: 'pnpm@12.16.1',
        reason: 'a build tool: not in a running container',
      },
      {
        component: 'API container',
        version: 'v0.0.0 (cccccccc)',
        reason: 'our code: the npm audit covers its packages',
      },
    ]);
  });

  it('takes exposure from the map: Traefik and what it routes face the Internet', () => {
    assert.equal(byName.Traefik.exposed, true);
    assert.equal(byName['Supabase Auth'].exposed, true);
    assert.equal(byName['Supabase Postgres'].exposed, false);
    assert.equal(byName.Redis.exposed, false);
  });

  it('counts Node.js, the host, and a component the map does not place as exposed', () => {
    for (const name of [
      'Node.js',
      'Linux kernel',
      'Docker',
      'Debian GNU/Linux 13 (trixie)',
      'Supabase New',
    ]) {
      assert.equal(byName[name].exposed, true, name);
    }
  });

  it('an unread versions part looks up the host alone, and says so', () => {
    const out = lookupComponents({ ...SNAPSHOT, versions: { read: 'failed' } }, TOPOLOGY);
    assert.equal(out.versionsRead, false);
    assert.deepEqual(
      out.lookup.map((c) => c.component),
      ['Debian GNU/Linux 13 (trixie)', 'Linux kernel', 'Docker'],
    );
  });
});

const COMPONENTS = lookupComponents(SNAPSHOT, TOPOLOGY);

/** An osv.json naming every OSV component of `components` as unread (OSV is not this test's matter). */
const osvFor = (components) => ({
  components: (components?.lookup ?? [])
    .filter((c) => c.key === 'traefik' || c.key === 'docker')
    .map((c) => ({
      component: c.component,
      key: c.key,
      package: 'p',
      read: 'unread',
      reason: 'not asked',
    })),
});
const OSV = 'https://osv.dev/vulnerability/';
const checkedAll = () =>
  COMPONENTS.lookup.map((c) => ({
    component: c.component,
    sources: [`${OSV}${c.component.length}`],
  }));
const finding = (extra = {}) => ({
  component: 'Traefik',
  id: 'CVE-2026-1111',
  severity: 'critical',
  affected: 'yes',
  source: `${OSV}CVE-2026-1111`,
  summary: 'A request smuggling flaw.',
  ...extra,
});
/** One row as `npmPart` writes it (its building is `ops-skill-cve-npm.test.mjs`). */
const NPM = {
  read: 'ok',
  commit: RUNNING,
  rows: [
    {
      package: 'ws',
      version: '8.18.0',
      id: 'GHSA-37g9-w4hg-h9qr',
      cves: [],
      severity: 'high',
      title: 'ws: memory exhaustion',
      patched: '>=8.23.0',
      path: 'apps__api>@mistralai/mistralai>ws',
      link: 'https://github.com/advisories/GHSA-37g9-w4hg-h9qr',
      exposed: true,
      fixedOnMain: true,
    },
  ],
};
const make = (findings, checked = checkedAll()) =>
  buildCve({
    components: COMPONENTS,
    osv: osvFor(COMPONENTS),
    npm: NPM,
    findings: { checked, findings },
    model: 'claude-sonnet-5-5',
    builtAt: '2026-12-21T05:40:00Z',
  });

describe('buildCve, the check', () => {
  it('accepts a CVE id and a GitHub id', () => {
    const out = make([finding(), finding({ id: 'GHSA-37g9-w4hg-h9qr', component: 'Redis' })]);
    assert.deepEqual(out.faults, undefined);
    assert.equal(out.cve.entries.length, 3);
  });

  for (const [what, bad, fault] of [
    ['no source', { source: undefined }, 'finding 0: the source is not an https link'],
    [
      'an http source',
      { source: 'http://osv.dev/x' },
      'finding 0: the source is not an https link',
    ],
    [
      'a bad id',
      { id: 'CVE-26-1' },
      'finding 0: the id is neither CVE-YYYY-N nor GHSA-xxxx-xxxx-xxxx',
    ],
    [
      'a made-up severity',
      { severity: 'medium' },
      'finding 0: the severity is not critical, high, moderate or low',
    ],
    ['a made-up affected', { affected: 'maybe' }, 'finding 0: affected is not yes, no or unsure'],
    [
      'a component not looked up',
      { component: 'Next.js' },
      'finding 0: Next.js is not a looked-up component',
    ],
  ]) {
    it(`refuses ${what}, and writes nothing`, () => {
      const out = make([finding(bad)]);
      assert.deepEqual([out.faults, out.cve], [[fault], undefined]);
    });
  }

  it('refuses a looked-up component that was not checked, or checked with no https source', () => {
    const checked = checkedAll().slice(1);
    checked[0] = { ...checked[0], sources: ['http://osv.dev/'] };
    assert.deepEqual(make([], checked).faults, [
      'checked: Node.js is missing',
      'checked: Traefik has no https source',
    ]);
  });

  it('keeps one row per component and id, and cuts the summary', () => {
    const out = make([finding({ summary: 's'.repeat(300) }), finding()]);
    const traefik = out.cve.entries.filter((r) => r.component === 'Traefik');
    assert.equal(traefik.length, 1);
    assert.equal(traefik[0].summary.length, 200);
  });
});

describe('buildCve, the decisions', () => {
  const decide = (extra) => make([finding(extra)]).cve.entries.find((r) => r.kind === 'component');

  for (const [what, extra, decision, reason] of [
    ['critical on an exposed component', {}, 'to handle', null],
    ['unsure counts as affected', { affected: 'unsure' }, 'to handle', null],
    [
      'high on a component inside the stack',
      { component: 'Redis', severity: 'high' },
      'set aside',
      'not exposed',
    ],
    ['moderate', { severity: 'moderate' }, 'set aside', 'below high'],
    ['a version outside the range', { affected: 'no' }, 'set aside', 'not affected'],
  ]) {
    it(`${what}: ${decision}`, () => {
      const r = decide(extra);
      assert.deepEqual([r.decision, r.reason], [decision, reason]);
    });
  }

  it('an npm row is decided the same way, and keeps its path and fixed-on-main mark', () => {
    const npm = make([]).cve.entries.find((r) => r.kind === 'npm');
    assert.deepEqual(
      [npm.component, npm.decision, npm.fixedOnMain, npm.path],
      ['ws', 'to handle', true, 'apps__api>@mistralai/mistralai>ws'],
    );
  });

  it('writes when, which model, which commit, each component checked, and the counts', () => {
    const { cve } = make([finding({ severity: 'low' })]);
    assert.deepEqual(
      [cve.schema, cve.builtAt, cve.model, cve.commit, cve.toHandle, cve.setAside],
      [1, '2026-12-21T05:40:00Z', 'claude-sonnet-5-5', RUNNING, 1, 1],
    );
    const traefik = cve.components.find((c) => c.component === 'Traefik');
    assert.deepEqual(traefik, {
      component: 'Traefik',
      version: 'v3.7.10',
      exposed: true,
      findings: 1,
      sources: [`${OSV}7`],
    });
    assert.deepEqual(cve.npm, { read: 'ok', reason: null, advisories: 1, dropped: 0 });
    assert.equal(cve.skipped.length, 4);
  });

  it('a model name that is not a word is written as unknown', () => {
    const out = buildCve({
      components: COMPONENTS,
      osv: osvFor(COMPONENTS),
      npm: NPM,
      findings: { checked: checkedAll(), findings: [] },
      model: 'x; rm -rf /',
      builtAt: 'now',
    });
    assert.equal(out.cve.model, 'unknown');
  });
});

describe('nothing to look up is not "all clear"', () => {
  const run = (components) =>
    buildCve({
      components,
      osv: osvFor(components),
      npm: NPM,
      findings: { checked: [], findings: [] },
      model: 'm',
      builtAt: 't',
    });

  it('refuses a snapshot whose versions or host part was unread', () => {
    const versions = lookupComponents({ ...SNAPSHOT, versions: { read: 'failed' } }, TOPOLOGY);
    const host = lookupComponents({ ...SNAPSHOT, host: { read: 'failed' } }, TOPOLOGY);
    assert.deepEqual(run(versions).faults, ["the snapshot's versions were unread"]);
    assert.deepEqual(run(host).faults, ["the snapshot's host part was unread"]);
  });

  it('refuses when components.json is unread', () => {
    assert.deepEqual(run(null).faults, ['components.json unread']);
    assert.deepEqual(run({ versionsRead: true }).faults, ['components.json unread']);
  });

  it('lists a component whose version is unread, with the reason', () => {
    const rows = [...SNAPSHOT.versions.rows, row('infrastructure', 'redis', 'Redis', 'unknown')];
    const out = lookupComponents({ ...SNAPSHOT, versions: { read: 'ok', rows } }, TOPOLOGY);
    assert.deepEqual(out.skipped.at(-1), {
      component: 'Redis',
      version: 'unknown',
      reason: 'version unread: it cannot be judged',
    });
  });

  it('two checked entries for one component: the last is judged, and nothing throws', () => {
    const checked = [{ component: 'Traefik', sources: 'not a list' }, ...checkedAll()];
    const out = make([], checked);
    assert.equal(out.faults, undefined);
    const odd = [...checkedAll(), { component: 'Traefik', sources: 'not a list' }];
    assert.deepEqual(make([], odd).faults, ['checked: Traefik has no https source']);
  });
});
