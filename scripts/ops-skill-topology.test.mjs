/**
 * The stack map of the ops dashboard (`.claude/skills/myclash-ops/dashboard/topology.json`,
 * ruling 1021) is a hand-kept file, and a hand-kept list rots. This holds it to the compose file
 * (`infra/docker-compose.prod.yml`) and to the versions read's keys
 * (`apps/api/src/modules/admin/system-versions.service.ts`). Each check is also run against a
 * copy broken on purpose, so a check that stops looking goes red here.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const TOPOLOGY = JSON.parse(
  readFileSync('.claude/skills/myclash-ops/dashboard/topology.json', 'utf8'),
);
const COMPOSE = readFileSync('infra/docker-compose.prod.yml', 'utf8');
const VERSIONS_SOURCE = readFileSync(
  'apps/api/src/modules/admin/system-versions.service.ts',
  'utf8',
);

/** The parties beyond the stack's containers that the map may draw. A closed list. */
const OUTSIDE = new Set([
  'internet',
  'claude-cloud',
  'healthchecks',
  'resend',
  'photo-bucket',
  'backup-bucket',
  'docker',
]);

/**
 * Each service of the compose file's `services:` block: its `depends_on` names and the first
 * labels of its own `Host(` rules (`@` for the bare domain). The infra gate's `parseServices`
 * runs its whole gate on import, so this reads only what the map needs.
 */
export function composeServices(text) {
  const lines = text.split(/\r?\n/u);
  const start = lines.indexOf('services:');
  const services = new Map();
  let current = null;
  let inDepends = false;
  for (const line of lines.slice(start + 1)) {
    // A comment names nothing: not a dependency, not a host, not the end of the block.
    if (/^\s*#/u.test(line)) continue;
    if (/^\S/u.test(line)) break;
    const name = /^ {2}([a-z][a-z0-9-]*):\s*$/u.exec(line)?.[1];
    if (name) {
      current = { dependsOn: new Set(), hosts: new Set() };
      services.set(name, current);
      inDepends = false;
      continue;
    }
    if (!current) continue;
    if (/^ {4}\S/u.test(line)) inDepends = /^ {4}depends_on:/u.test(line);
    // `      db: { condition: … }` or `      - db`, at exactly six spaces: a block-style
    // `condition:` one level deeper is not a service.
    const dependency = inDepends && /^ {6}(?:- )?([a-z][a-z0-9-]*)/u.exec(line)?.[1];
    if (dependency) current.dependsOn.add(dependency);
    for (const [, host] of line.matchAll(/Host\(`([^`]*)`\)/gu)) {
      current.hosts.add(host === '${DOMAIN}' ? '@' : host.replace(/\.\$\{DOMAIN\}$/u, ''));
    }
  }
  return services;
}

/** The versions read's key for each service (`infrastructureServiceKeys`, `appContainerLabels`). */
export function versionKeys(source) {
  const block = (name) =>
    new RegExp(`const ${name}: Record<string, string> = \\{([^}]*)\\}`, 'u').exec(source)?.[1] ??
    '';
  const keys = new Map();
  for (const [, service, key] of block('infrastructureServiceKeys').matchAll(
    /'?([a-z][a-z-]*)'?: '([A-Za-z]+)'/gu,
  )) {
    keys.set(service, key);
  }
  for (const [, service] of block('appContainerLabels').matchAll(/'?([a-z][a-z-]*)'?: '/gu)) {
    keys.set(service, service);
  }
  return keys;
}

/** Everything the map gets wrong against the compose file and the versions keys. */
export function topologyProblems(topology, services, keys) {
  const problems = [];
  const boxes = new Map(topology.boxes.map((box) => [box.id, box]));
  const linked = new Set(topology.links.map((link) => `${link.from}>${link.to}`));
  for (const link of topology.links) {
    for (const end of [link.from, link.to]) {
      if (!boxes.has(end)) problems.push(`link to no box: ${end}`);
    }
  }
  for (const name of services.keys()) {
    if (boxes.get(name)?.kind !== 'service') problems.push(`service with no box: ${name}`);
  }
  for (const box of boxes.values()) {
    if (box.kind === 'service' && !services.has(box.id)) {
      problems.push(`box names no service: ${box.id}`);
    }
    if (box.kind === 'outside' && !OUTSIDE.has(box.id)) {
      problems.push(`outside box not on the list: ${box.id}`);
    }
    if (box.kind !== 'service' && box.kind !== 'outside') problems.push(`box kind: ${box.id}`);
  }
  for (const [name, service] of services) {
    for (const dependency of service.dependsOn) {
      if (!linked.has(`${name}>${dependency}`)) {
        problems.push(`depends_on with no link: ${name}>${dependency}`);
      }
    }
    const box = boxes.get(name);
    for (const host of box?.hosts ?? []) {
      if (!service.hosts.has(host)) problems.push(`host not in its rules: ${name} ${host}`);
    }
    // Traefik serves its own dashboard host: no link to itself.
    if (box?.hosts?.length && name !== 'traefik' && !linked.has(`traefik>${name}`)) {
      problems.push(`hosted box with no Traefik link: ${name}`);
    }
    if ((box?.versionKey ?? null) !== (keys.get(name) ?? null)) {
      problems.push(`versionKey: ${name}`);
    }
  }
  return problems;
}

const SERVICES = composeServices(COMPOSE);
const KEYS = versionKeys(VERSIONS_SOURCE);
const copy = () => structuredClone(TOPOLOGY);

describe('the stack map', () => {
  it('reads the compose file and the versions keys', () => {
    assert.ok(SERVICES.size >= 16, `${SERVICES.size} services`);
    assert.deepEqual([...SERVICES.get('supabase-storage').dependsOn].sort(), [
      'db',
      'supabase-rest',
    ]);
    assert.deepEqual([...SERVICES.get('web-marketing').hosts].sort(), ['@', 'www']);
    assert.equal(KEYS.get('db'), 'postgres');
    assert.equal(KEYS.get('web-staff'), 'web-staff');
    assert.equal(KEYS.has('ops-runner'), false);
  });

  it('reads block-style depends_on and skips comments', () => {
    const text = [
      'services:',
      '  a:',
      '    depends_on:',
      '      b:',
      '        condition: service_healthy',
      '# - traefik.http.routers.x.rule=Host(`old.${DOMAIN}`)',
      '    labels:',
      '      - traefik.http.routers.a.rule=Host(`a.${DOMAIN}`)',
      '  b:',
      'volumes:',
      '  c:',
    ].join('\n');
    const services = composeServices(text);
    assert.deepEqual([...services.keys()], ['a', 'b']);
    assert.deepEqual([...services.get('a').dependsOn], ['b']);
    assert.deepEqual([...services.get('a').hosts], ['a']);
  });

  it('matches the compose file and the versions keys', () => {
    assert.deepEqual(topologyProblems(TOPOLOGY, SERVICES, KEYS), []);
  });

  it('a service added to the compose file alone is a problem', () => {
    const services = new Map(SERVICES).set('new-thing', { dependsOn: new Set(), hosts: new Set() });
    assert.deepEqual(topologyProblems(TOPOLOGY, services, KEYS), [
      'service with no box: new-thing',
    ]);
  });

  it('a service box that names no service is a problem', () => {
    const topology = copy();
    topology.boxes.push({ id: 'workerr', kind: 'service', label: 'x', x: 0, y: 0 });
    assert.deepEqual(topologyProblems(topology, SERVICES, KEYS), ['box names no service: workerr']);
  });

  it('an outside box off the closed list is a problem', () => {
    const topology = copy();
    topology.boxes.push({ id: 'workerr', kind: 'outside', label: 'x', x: 0, y: 0 });
    assert.deepEqual(topologyProblems(topology, SERVICES, KEYS), [
      'outside box not on the list: workerr',
    ]);
  });

  it('a depends_on pair with no link is a problem', () => {
    const topology = copy();
    topology.links = topology.links.filter((l) => !(l.from === 'api' && l.to === 'redis'));
    assert.deepEqual(topologyProblems(topology, SERVICES, KEYS), [
      'depends_on with no link: api>redis',
    ]);
  });

  it('a host label the service does not route is a problem', () => {
    const topology = copy();
    topology.boxes.find((b) => b.id === 'web-admin').hosts = ['admin', 'shop'];
    assert.deepEqual(topologyProblems(topology, SERVICES, KEYS), [
      'host not in its rules: web-admin shop',
    ]);
  });

  it('a hosted box with no link from Traefik is a problem', () => {
    const topology = copy();
    topology.links = topology.links.filter((l) => !(l.from === 'traefik' && l.to === 'web-staff'));
    assert.deepEqual(topologyProblems(topology, SERVICES, KEYS), [
      'hosted box with no Traefik link: web-staff',
    ]);
  });

  it('a wrong or missing versionKey is a problem', () => {
    const topology = copy();
    topology.boxes.find((b) => b.id === 'db').versionKey = 'db';
    delete topology.boxes.find((b) => b.id === 'worker').versionKey;
    assert.deepEqual(topologyProblems(topology, SERVICES, KEYS), [
      'versionKey: db',
      'versionKey: worker',
    ]);
  });

  it('a link to no box is a problem', () => {
    const topology = copy();
    topology.links.push({ from: 'api', to: 'nowhere', label: 'x' });
    assert.deepEqual(topologyProblems(topology, SERVICES, KEYS), ['link to no box: nowhere']);
  });
});
