/**
 * The ops dashboard's snapshot (ops dashboard spec, slice 1), after the email and the push:
 *
 *   node .claude/skills/myclash-ops/dashboard-snapshot.mjs <dir> <type> "<subject>"
 *
 * It reads what the round, the repairs and the report left in `<dir>` and writes
 * `<dir>/snapshot.json`, which the run then uploads to the dashboard (SKILL.md §9). It prints one
 * line, `snapshot <n> bytes, built <time>`, and never an answer.
 *
 * Built field by field, as `maskBackups` is (`apps/api/src/modules/ops-agent/mask.ts`): only the
 * fields named here pass, so a field the door adds later never reaches the page, and neither an
 * Event's name nor the host's name does. A read that failed left no file (`clearRun` emptied the
 * folder first): its part is `{ read: 'failed' }`, never a figure. The report's sections come from
 * `splitSections`, the one owner of their names, so the page says what the email says.
 *
 * Commits behind `main` are counted in the run's own clone. The cloud clone is shallow and its
 * `origin/main` can be stale (a probe, 2026-12-15: 25 read for a true 55), so main is fetched
 * first; anything it cannot tell is `unknown`, never 0. The fetch writes only under `.git/`.
 *
 * It also calls each public name from outside the VPS (`outside-view.mjs`, slice 3b), so it starts
 * itself again through the cloud's proxy first; `MYCLASH_OUTSIDE_VIEW=off` skips those calls. With
 * `MYCLASH_UPTIME_PAGE=<status page id>` it also reads that UptimeRobot page's feed (`uptime-feed.mjs`,
 * slice 3c). The round's `health-history.json` becomes `history`, one row per UTC hour
 * (`dashboard-history.mjs`, slice 4), and `backup-history.json` becomes `backupNights`, one row per
 * due backup (`dashboard-backups.mjs`, slice 5). `activity.json` becomes `activity`
 * (`dashboard-activity.mjs`) and `ci.json` becomes `ci`, judged by the list of checks of each run's
 * own commit, read from the clone (`dashboard-ci.mjs`, slice 6). `waiting.json` becomes `waiting`
 * (`dashboard-waiting.mjs`, slice 7), `server.json` `server` (`dashboard-server.mjs`, slice 9), and
 * `traffic.json` `traffic` (`dashboard-traffic.mjs`, slice 8).
 *
 * Plain Node on purpose: the cloud run is a fresh clone with no `node_modules` and no build.
 * Exit codes: 0 written, 2 usage error, 1 a crash (a folder that does not exist).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RESTARTABLE_SERVICES } from '../../../infra/ops-runner/container-actions.mjs';
import { logServices } from './door.mjs';
import { relaunchThroughProxy } from './env-proxy.mjs';
import {
  DOMAIN,
  guardedOutsideView,
  letLateNetworkErrorsPass,
  liveDeps,
  publicNames,
} from './outside-view.mjs';
import { activityPart } from './dashboard-activity.mjs';
import { backupNightsPart } from './dashboard-backups.mjs';
import { ciPart, gateLists } from './dashboard-ci.mjs';
import { historyPart } from './dashboard-history.mjs';
import { serverHeadline, serverPart } from './dashboard-server.mjs';
import { trafficPart, trafficWords } from './dashboard-traffic.mjs';
import { findingsWords, waitingHeadline, waitingPart } from './dashboard-waiting.mjs';
import { splitSections } from './report-html.mjs';
import { uptimeFeed, uptimePart } from './uptime-feed.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVICES_FILE = path.join(
  HERE,
  '../../../apps/api/src/modules/ops-agent/agent-log-services.ts',
);
const TOPOLOGY_FILE = path.join(HERE, 'dashboard/topology.json');

const COMMIT = /^[0-9a-f]{40}$/u;
const WORD = /^[A-Za-z0-9_.-]{1,40}$/u;
const HOST = /^[a-z0-9.-]{1,100}$/u;
/** A metric with figures; any other status (`unavailable`, `not_configured`) keeps its status alone. */
const MEASURED = new Set(['healthy', 'warning', 'critical']);
const LOG_LINES = 5;
const LOG_LINE_MAX = 200;
const ANSI = /\u001b\[[0-9;]*m/gu;
export const MAIN = 'refs/remotes/origin/main';

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const bool = (v) => (typeof v === 'boolean' ? v : null);
const word = (v) => (typeof v === 'string' && WORD.test(v) ? v : null);
const time = (v) => text(v, 40);
const commit = (v) => (typeof v === 'string' && COMMIT.test(v) ? v : 'unknown');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);
const FAILED = Object.freeze({ read: 'failed' });

/** Each line of a trace, cut, and its `end <how>` apart. */
function traceLines(raw, max) {
  return String(raw ?? '')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, max)
    .map((line) => line.slice(0, LOG_LINE_MAX));
}

function runPart(files, { type, subject, builtAt }) {
  const round = files['round.txt'];
  const lines = traceLines(round, 80);
  const end = lines.findLast((line) => /^end \S+$/u.test(line));
  const report = files['report.txt'];
  const sections = new Map(
    typeof report === 'string' ? splitSections(report).map((s) => [s.name, s.rows]) : [],
  );
  const rows = (name) => (sections.get(name) ?? []).map((row) => row.slice(0, 500));
  return {
    type,
    subject: text(subject, 200) ?? '',
    builtAt,
    round: {
      end: round === undefined ? 'missing' : (end?.slice(4) ?? 'none'),
      lines: lines.filter((line) => line !== end),
    },
    actions: traceLines(files['act.txt'], 40),
    report: typeof report === 'string' ? 'ok' : 'missing',
    verdict: rows('Verdict'),
    problems: rows('Problems (wait for you)'),
    notes: rows('Notes'),
    doneByClaude: rows('Done by Claude'),
  };
}

function deployPart(versions, behindMain) {
  if (!isObject(versions) || !isObject(versions.deploy)) return { ...FAILED, behindMain };
  const { deploy } = versions;
  const running = commit(versions.runningCommit);
  const deployed = commit(deploy.deployedCommit);
  return {
    read: 'ok',
    kind: word(deploy.kind),
    deployedAt: time(deploy.deployedAt),
    deployedCommit: deployed,
    previousCommit: commit(deploy.previousCommit),
    runningCommit: running,
    commitsAgree: running === 'unknown' || deployed === 'unknown' ? null : running === deployed,
    behindMain,
  };
}

/** One metric: its status alone when it has no figures, else its status and the named figures. */
function metric(m, figures) {
  if (!isObject(m)) return FAILED;
  if (!MEASURED.has(m.status)) return { status: word(m.status) };
  return { status: m.status, ...figures(m) };
}

const database = (m) =>
  metric(m, (d) => ({
    connectionsInUse: num(d.connections?.inUse),
    connectionsMax: num(d.connections?.max),
    headroom: num(d.connections?.headroom),
    active: num(d.connections?.byState?.active),
    idle: num(d.connections?.byState?.idle),
    idleInTransaction: num(d.connections?.byState?.idleInTransaction),
    sizeBytes: num(d.databaseSizeBytes),
    longestQuerySeconds: num(d.longestQuerySeconds),
    cacheHitRatio: num(d.cacheHitRatio),
    uptimeSeconds: num(d.uptimeSeconds),
  }));

const queues = (m) =>
  metric(m, (q) => ({
    totalWaiting: num(q.totalWaiting),
    totalFailed: num(q.totalFailed),
    rows: list(q.queues).map((row) => ({
      name: word(row?.name),
      active: num(row?.active),
      waiting: num(row?.waiting),
      delayed: num(row?.delayed),
      failed: num(row?.failed),
      consumers: num(row?.consumers),
    })),
  }));

function workerPing(reading) {
  if (!isObject(reading)) return FAILED;
  if (reading.read !== 'ok') return { read: word(reading.read) };
  const state = isObject(reading.state) ? reading.state : {};
  return {
    read: 'ok',
    config: word(state.config),
    checkedAt: time(state.checkedAt),
    lastOkAt: time(state.lastOkAt),
    failing: bool(state.failing),
  };
}

function healthPart(h) {
  if (!isObject(h)) return FAILED;
  return {
    read: 'ok',
    checkedAt: time(h.checkedAt),
    overall: word(h.overall),
    database: database(h.database),
    redis: metric(h.redis, (r) => ({
      usedMemoryBytes: num(r.usedMemoryBytes),
      maxMemoryBytes: num(r.maxMemoryBytes),
      keys: num(r.keys),
      connectedClients: num(r.connectedClients),
    })),
    queues: queues(h.queues),
    disk: metric(h.disk, (d) => ({
      sizeBytes: num(d.sizeBytes),
      usedBytes: num(d.usedBytes),
      availBytes: num(d.availBytes),
      usePercent: num(d.usePercent),
    })),
    photoStorage: metric(h.photoStorage, (p) => ({ latencyMs: num(p.latencyMs) })),
    containers: metric(h.containers, (c) => ({ running: num(c.running), total: num(c.total) })),
    workerPing: workerPing(h.agentWatcher),
  };
}

function containersPart(c) {
  if (!isObject(c) || !Array.isArray(c.containers)) return FAILED;
  return {
    read: 'ok',
    rows: c.containers.map((row) => ({
      service: word(row?.service),
      state: word(row?.state),
      health: word(row?.health),
      exitCode: num(row?.exitCode),
      status: text(row?.status, 80),
    })),
  };
}

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u;
const DETAIL_READS = ['stats', 'networks', 'restarts', 'disk'];

/** One container's detail, without its container name (the service names it). */
function containerDetailRow(row) {
  return {
    addresses: list(row?.networks).map((n) => ({
      network: word(n?.network),
      address: typeof n?.address === 'string' && IPV4.test(n.address) ? n.address : null,
    })),
    ports: list(row?.ports).map((p) => ({
      published: num(p?.published),
      target: num(p?.target),
      protocol: word(p?.protocol),
      loopback: bool(p?.loopback),
    })),
    cpuPercent: num(row?.cpuPercent),
    memUsedBytes: num(row?.memUsedBytes),
    memLimitBytes: num(row?.memLimitBytes),
    restarts: num(row?.restarts),
    startedAt: time(row?.startedAt),
  };
}

/** The door's container detail (slice 3): each container's addresses, ports, load, restarts. */
function containerDetailPart(d) {
  if (!isObject(d) || !Array.isArray(d.containers)) return FAILED;
  const reads = isObject(d.reads) ? d.reads : {};
  return {
    read: 'ok',
    reads: Object.fromEntries(DETAIL_READS.map((k) => [k, reads[k] === 'ok' ? 'ok' : 'failed'])),
    rows: d.containers.map((row) => ({ service: word(row?.service), ...containerDetailRow(row) })),
    dockerDisk: Array.isArray(d.dockerDisk)
      ? d.dockerDisk.map((r) => ({
          type: text(r?.type, 30),
          total: num(r?.total),
          active: num(r?.active),
          sizeBytes: num(r?.sizeBytes),
          reclaimableBytes: num(r?.reclaimableBytes),
        }))
      : null,
  };
}

/** Every component but the `deploy` group's: its backup file is a server path. */
function versionsPart(v) {
  if (!isObject(v) || !Array.isArray(v.groups)) return FAILED;
  const rows = v.groups
    .filter((group) => group?.key !== 'deploy')
    .flatMap((group) =>
      list(group.components).map((component) => ({
        group: word(group.key),
        key: word(component?.key),
        label: text(component?.label, 60),
        version: text(component?.version, 80),
        status: word(component?.status),
      })),
    );
  return { read: 'ok', rows };
}

function backupsPart(b) {
  if (!isObject(b)) return FAILED;
  const last = isObject(b.lastBackup) ? b.lastBackup : null;
  const running = isObject(b.runningOperation) ? b.runningOperation : null;
  return {
    read: 'ok',
    cloudConfigured: bool(b.cloudConfigured),
    cloudRead: word(b.cloudRead),
    last: last && {
      timestamp: time(last.timestamp),
      status: word(last.status),
      finishedAt: time(last.finishedAt),
      localAvailable: bool(last.localAvailable),
      cloudAvailable: bool(last.cloudAvailable),
    },
    running: running && {
      kind: word(running.kind),
      status: word(running.status),
      startedAt: time(running.startedAt),
    },
  };
}

/**
 * The run's two backup reads: those `act backup` made once its backup was over when it left both, so
 * a night repaired this morning reads repaired; else the round's.
 */
function backupFiles(files) {
  const after = [files['backups-after.json'], files['backup-history-after.json']];
  const [state, history] = after.every(isObject)
    ? after
    : [files['backups.json'], files['backup-history.json']];
  return { state, history };
}

function certificatesPart(t) {
  if (!isObject(t) || !Array.isArray(t.certificates)) return FAILED;
  return {
    read: 'ok',
    minDays: num(t.minDays),
    rows: t.certificates.map((row) => ({
      host: typeof row?.host === 'string' && HOST.test(row.host) ? row.host : null,
      reachable: bool(row?.reachable),
      caType: word(row?.caType),
      health: word(row?.health),
      daysUntilExpiry: num(row?.daysUntilExpiry),
      validTo: time(row?.validTo),
    })),
  };
}

/** The host's facts, without its name. */
function hostPart(h) {
  if (!isObject(h)) return FAILED;
  return {
    read: 'ok',
    source: word(h.source),
    os: text(h.os, 80),
    osVersion: text(h.osVersion, 40),
    kernel: text(h.kernelVersion, 80),
    architecture: word(h.architecture),
    docker: text(h.dockerVersion, 40),
    cpuCount: num(h.cpuCount),
    memoryTotalBytes: num(h.memoryTotalBytes),
    diskTotalBytes: num(h.diskTotalBytes),
    diskUsedBytes: num(h.diskUsedBytes),
    diskAvailBytes: num(h.diskAvailBytes),
  };
}

/** Per service: the count of error lines and the 5 latest distinct ones, cut, as text. */
function logsPart(files, services) {
  return services.map((service) => {
    const log = files[`log-${service}.json`];
    if (!isObject(log) || !Array.isArray(log.lines)) return { service, read: 'failed' };
    const lines = [];
    for (const line of [...log.lines].reverse()) {
      // A terminal's colour codes (NestJS logs carry them) would print as noise on the page.
      const cut = String(line).replace(ANSI, '').slice(0, LOG_LINE_MAX);
      if (!lines.includes(cut)) lines.push(cut);
      if (lines.length === LOG_LINES) break;
    }
    return {
      service,
      read: 'ok',
      errorLines: log.lines.length,
      truncated: log.truncated === true,
      lines,
    };
  });
}

function inventoryPart(versions, host) {
  const rows = (versions.rows ?? [])
    .filter((row) => row.version && row.version !== 'unknown' && row.label)
    .map((row) => ({ component: row.label, version: row.version }));
  const add = (component, version) => version && rows.push({ component, version });
  if (host.read === 'ok') {
    add(host.os, host.osVersion);
    add('Linux kernel', host.kernel);
    add('Docker', host.docker);
  }
  return rows;
}

/** A certificate row serves a box when its first label is one of the box's (`@`: the bare domain). */
function servesBox(host, labels) {
  const parts = String(host ?? '').split('.');
  return labels.some((label) => (label === '@' ? parts.length === 2 : parts[0] === label));
}

/**
 * This run's container repairs, by service, from `act.txt`: `200 act restart worker`, then its
 * `after …` line. The containers were read before the repairs, so the map shows both (the page and
 * the email then agree). Healed as SKILL.md §7 says: `after running healthy` or `after running none`.
 */
export function repairsByService(actText) {
  const repairs = new Map();
  let current = null;
  for (const line of traceLines(actText, 40)) {
    const act = /^\d{3} act (restart|start) ([a-z][a-z-]{0,40})$/u.exec(line);
    if (act) {
      current = { action: act[1], after: null, healed: false };
      repairs.set(act[2], current);
    } else if (current && line.startsWith('after ')) {
      current.after = line.slice(6);
      current.healed = /^running (healthy|none)$/u.test(current.after);
      current = null;
    }
  }
  return repairs;
}

const withoutService = ({ service: _service, ...rest }) => rest;

function serviceBox(box, parts) {
  const { containers, versions, certificates, logs, restartable, repairs, containerDetail } = parts;
  const row = containers.rows?.find((r) => r.service === box.id);
  const detailRow = containerDetail.rows?.find((r) => r.service === box.id);
  const log = logs.find((l) => l.service === box.id && l.read === 'ok');
  const hosts = list(box.hosts);
  return {
    hosts,
    state: containers.read === 'ok' ? (row?.state ?? 'missing') : 'unknown',
    health: row?.health ?? null,
    exitCode: row?.exitCode ?? null,
    version: versions.rows?.find((v) => v.key === box.versionKey)?.version ?? null,
    errorLines: log?.errorLines ?? null,
    certificates: (certificates.rows ?? [])
      .filter((c) => hosts.length && servesBox(c.host, hosts))
      .map((c) => ({ host: c.host, daysUntilExpiry: c.daysUntilExpiry })),
    restartable: restartable.has(box.id),
    repair: repairs.get(box.id) ?? null,
    // Addresses, ports, CPU, memory, restarts (slice 3); null when that read failed or has no row.
    detail: detailRow ? withoutService(detailRow) : null,
  };
}

function mapPart(topology, parts) {
  return {
    boxes: topology.boxes.map((box) => {
      const base = { id: box.id, kind: box.kind, label: box.label, x: box.x, y: box.y };
      return box.kind === 'service' ? { ...base, ...serviceBox(box, parts) } : base;
    }),
    links: topology.links.map(({ from, to, label }) => ({ from, to, label })),
  };
}

const IPV6 = /^[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}$/iu;
const PROXY_STATUSES = new Set([403, 502]);

/**
 * The outside view (slice 3b, ruling 1030), name by name, from `outside-view.mjs`: `off` when the
 * run was told not to call, `failed` with no result.
 */
function outsidePart(o) {
  if (o === 'off') return { read: 'off' };
  if (!isObject(o) || !Array.isArray(o.names)) return FAILED;
  return {
    read: 'ok',
    checkedAt: time(o.checkedAt),
    names: o.names.map((n) => ({
      name: typeof n?.name === 'string' && HOST.test(n.name) ? n.name : null,
      box: word(n?.box),
      addresses: list(n?.addresses)
        .filter((a) => typeof a === 'string' && (IPV4.test(a) || IPV6.test(a)))
        .slice(0, 4),
      dns: word(n?.dns),
      status: Number.isInteger(n?.status) ? n.status : null,
      ms: num(n?.ms),
      staging: bool(n?.staging),
      error: word(n?.error),
      proxyStatus: PROXY_STATUSES.has(n?.proxyStatus) ? n.proxyStatus : null,
    })),
  };
}

function eventLivePart(e) {
  if (!isObject(e) || typeof e.live !== 'boolean') return { state: 'unknown', events: null };
  return {
    state: e.live ? 'live' : 'notLive',
    events: Array.isArray(e.events) ? e.events.length : null,
  };
}

/**
 * The snapshot, from the run's files (`{ 'versions.json': parsed, 'round.txt': text, … }`, a
 * missing or unreadable file absent) and `{ type, subject, builtAt, behindMain, logServices,
 * restartable, topology, outside, uptime }` (`outside`: the outside view's result, or `off`;
 * `uptime`: the status page's feed, `off` or `failed`).
 */
export function buildSnapshot(files, options) {
  const versions = versionsPart(files['versions.json']);
  const host = hostPart(files['host.json']);
  const parts = {
    containers: containersPart(files['containers.json']),
    versions,
    certificates: certificatesPart(files['tls.json']),
    logs: logsPart(files, options.logServices),
    restartable: options.restartable,
    repairs: repairsByService(files['act.txt']),
    containerDetail: containerDetailPart(files['container-detail.json']),
  };
  return {
    schema: 1,
    run: runPart(files, options),
    eventLive: eventLivePart(files['events-live.json']),
    deploy: deployPart(files['versions.json'], options.behindMain),
    health: healthPart(files['runtime-health.json']),
    containers: parts.containers,
    containerDetail: parts.containerDetail,
    versions,
    inventory: inventoryPart(versions, host),
    backups: backupsPart(backupFiles(files).state),
    backupNights: backupNightsPart(backupFiles(files).history),
    certificates: parts.certificates,
    host,
    logs: parts.logs,
    map: mapPart(options.topology, parts),
    outside: outsidePart(options.outside),
    uptime: uptimePart(options.uptime, options.builtAt),
    history: historyPart(files['health-history.json']),
    activity: activityPart(files['activity.json']),
    ci: ciPart(files['ci.json'], options.checksAt),
    waiting: decisionsPart(files['waiting.json']),
    server: serverWithHeadline(files['server.json'], files['runtime-health.json']?.disk?.status),
    traffic: trafficWithWords(files['traffic.json']),
  };
}

/** The console: the `admin` host of the map's `web-admin` box (a test holds the two equal). */
const CONSOLE = `https://admin.${DOMAIN}`;

/** The server and who signed in to it, with the page's first line (slice 9). */
function serverWithHeadline(answer, diskStatus) {
  const part = serverPart(answer, diskStatus);
  return part.read === 'ok' ? { ...part, headline: serverHeadline(part) } : part;
}

/** How busy MyClash was, with the page's sentences (slice 8). */
function trafficWithWords(answer) {
  const part = trafficPart(answer);
  return part.read === 'ok' ? { ...part, words: trafficWords(part) } : part;
}

/** What waits for a decision, with the page's first line and links to the console (slice 7). */
function decisionsPart(answer) {
  const part = waitingPart(answer, CONSOLE);
  if (part.read !== 'ok') return part;
  return { ...part, headline: waitingHeadline(part), findingsWords: findingsWords(part) };
}

/**
 * Fetches `main` into the clone, with its whole history: the cloud clone is shallow and its
 * `origin/main` can be stale, so the refspec is written out. True when the fetch worked. The CVE
 * watch's npm audit fetches through this too (one owner). Writes only under `.git/`.
 */
export function fetchMain(git) {
  const shallow = git(['rev-parse', '--is-shallow-repository']);
  if (shallow.status !== 0) return false;
  const unshallow = shallow.stdout.trim() === 'true' ? ['--unshallow'] : [];
  return git(['fetch', '--quiet', ...unshallow, 'origin', `+refs/heads/main:${MAIN}`]).status === 0;
}

/**
 * Commits between what the API runs and `main`, or `unknown`. `git(args)` answers
 * `{ status, stdout }` in the run's clone.
 */
export function commitsBehind(running, git) {
  if (typeof running !== 'string' || !COMMIT.test(running)) return 'unknown';
  if (!fetchMain(git)) return 'unknown';
  if (git(['merge-base', '--is-ancestor', running, MAIN]).status !== 0) return 'unknown';
  const count = git(['rev-list', '--count', `${running}..${MAIN}`]);
  const n = Number(count.stdout.trim());
  return count.status === 0 && /^\d+$/u.test(count.stdout.trim()) && Number.isInteger(n)
    ? n
    : 'unknown';
}

const JSON_FILES = [
  'versions',
  'runtime-health',
  'containers',
  'events-live',
  'backups',
  'tls',
  'host',
  'container-detail',
  'health-history',
  'backup-history',
  'activity',
  'ci',
  'waiting',
  'server',
  'traffic',
  'backups-after',
  'backup-history-after',
];
const TEXT_FILES = ['round.txt', 'act.txt', 'report.txt'];

/** The run's files: each answer parsed, each trace as text; a missing or unreadable one absent. */
export function readRunFiles(dir) {
  const files = {};
  const names = readdirSync(dir).filter((name) => /^log-[a-z][a-z-]*\.json$/u.test(name));
  for (const name of [...JSON_FILES.map((n) => `${n}.json`), ...names]) {
    try {
      files[name] = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
    } catch {
      // A read that failed left no file, or a file cut on the way: the part says `failed`.
    }
  }
  for (const name of TEXT_FILES) {
    try {
      files[name] = readFileSync(path.join(dir, name), 'utf8');
    } catch {
      // No trace: the part says `missing`.
    }
  }
  return files;
}

/**
 * git in the run's clone (the working folder). A fetch may take 2 minutes; a cut call failed. The
 * CVE watch's `git show` of a lockfile (about half a megabyte) runs through this too (one owner).
 */
export function cloneGit(args) {
  const run = spawnSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: args[0] === 'fetch' ? 120_000 : 30_000,
  });
  return spawnResult(run);
}

/**
 * A git call's answer. A git killed by its timeout or a signal, or one that never started, has no
 * exit code: it reads -1, never 1, which `git grep` uses for "nothing found" (the CVE watch's
 * ruled-out check would then pass on a search that never ran).
 */
export function spawnResult(run) {
  return { status: run.status ?? -1, stdout: run.stdout ?? '' };
}

async function main([dir, type, subject = '']) {
  if (!dir || !/^[a-z]{1,20}$/u.test(type ?? '')) {
    console.error('usage: node dashboard-snapshot.mjs <dir> <type> "<subject>"');
    return 2;
  }
  const files = readRunFiles(dir);
  const builtAt = new Date().toISOString().replace(/\.\d+Z$/u, 'Z');
  const topology = JSON.parse(readFileSync(TOPOLOGY_FILE, 'utf8'));
  // A test runs this file for real: it sets `off`, and nothing calls production.
  // A failed or slow view is `failed` in its own part; the snapshot is still written, and a socket
  // the proxy resets after its request failed does not kill the run.
  if (process.env.MYCLASH_OUTSIDE_VIEW !== 'off') letLateNetworkErrorsPass();
  // The status page's feed (slice 3c) only when the run names its page; never a throw.
  const [outside, uptime] = await Promise.all([
    process.env.MYCLASH_OUTSIDE_VIEW === 'off'
      ? 'off'
      : guardedOutsideView(publicNames(topology, DOMAIN), () =>
          liveDeps(readFileSync(path.join(HERE, 'staging-root.pem'), 'utf8')),
        ),
    uptimeFeed(process.env),
  ]);
  const snapshot = buildSnapshot(files, {
    type,
    subject,
    builtAt,
    behindMain: commitsBehind(files['versions.json']?.runningCommit, cloneGit),
    logServices: logServices(readFileSync(SERVICES_FILE, 'utf8')),
    restartable: RESTARTABLE_SERVICES,
    topology,
    outside,
    uptime,
    checksAt: gateLists(cloneGit, () => fetchMain(cloneGit)),
  });
  const body = JSON.stringify(snapshot);
  writeFileSync(path.join(dir, 'snapshot.json'), body);
  // The run copies this time into the dataset's `updated.at` (SKILL.md §9): one clock for both.
  console.log(`snapshot ${Buffer.byteLength(body)} bytes, built ${builtAt}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // Through the cloud's proxy, as `door.mjs`: without it every name answers the cloud's own gateway.
  process.exitCode = relaunchThroughProxy() ?? (await main(process.argv.slice(2)));
}
