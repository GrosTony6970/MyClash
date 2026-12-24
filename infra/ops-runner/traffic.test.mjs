/** The reading made once a minute, and its two answers (ops dashboard slice 8). */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { parseMetrics } from './traffic-counts.mjs';
import { createTraffic, jobRuns } from './traffic.mjs';
import { MINUTE, SLOT, isoOf } from './traffic.fixtures.mjs';

const ENTRY =
  'traefik_entrypoint_requests_total{code="200",entrypoint="websecure",method="GET",protocol="http"}';
const metrics = (requests) =>
  parseMetrics(
    `process_start_time_seconds 1\ntraefik_config_reloads_total 1\n${ENTRY} ${requests}\n`,
  );

/** A runner whose clock and readings the test moves. `at` is the clock, in minutes. */
function runner(rootDir = mkdtempSync(path.join(tmpdir(), 'traffic-'))) {
  const state = {
    at: SLOT + 1,
    requests: 1000,
    cpu: 20,
    traefik: true,
    load: true,
    marked: false,
    containers: [],
  };
  const said = [];
  const traffic = createTraffic({
    rootDir,
    now: () => state.at * MINUTE + 200,
    warn: (line) => said.push(line),
    readMetrics: async () => {
      if (!state.traefik) throw new Error('marker-traefik 172.18.0.2');
      return metrics(state.requests);
    },
    readLoad: async () => {
      if (!state.load) throw new Error('marker-load');
      return { cpu: state.cpu, memory: 40, containers: state.containers };
    },
    marked: async () => state.marked,
  });
  /** One minute passes, with this many requests in it. */
  const pass = async (requests = 0, minutes = 1) => {
    state.at += minutes;
    state.requests += requests;
    await traffic.tick();
  };
  const counted = async () =>
    (await traffic.answer()).hours.reduce((sum, hour) => sum + hour.sites.other.requests, 0);
  return { state, said, traffic, pass, counted, rootDir };
}

describe('once a minute', () => {
  it('the first reading is only a start: Traefik’s total is not this minute’s', async () => {
    const { traffic, pass, counted } = runner();
    await traffic.tick();
    assert.equal(await counted(), 0);
    await pass(30);
    assert.equal(await counted(), 30);
  });

  it('the first reading has no containers to compare, and that is no fault', async () => {
    const { state, said, traffic, pass } = runner();
    state.containers = null;
    await traffic.tick();
    assert.deepEqual(said, []);
    await pass();
    assert.deepEqual(said, ['the containers: not read']);
  });

  it('tells of the minute that ended: 11:00 is still the hour of 10:59', async () => {
    const { state, traffic, pass } = runner();
    state.at = Date.parse('2026-12-19T09:59:00Z') / MINUTE;
    await traffic.tick();
    await pass(30);
    const { hours } = await traffic.answer();
    assert.deepEqual(
      hours.map((one) => one.hour),
      ['2026-12-19T09:00:00.000Z'],
    );
  });

  it('a reading that failed is made up by the next one', async () => {
    const { state, said, traffic, pass, counted } = runner();
    await traffic.tick();
    state.traefik = false;
    await pass(30);
    await pass(30);
    assert.equal(await counted(), 0);
    state.traefik = true;
    await pass(30);
    assert.equal(await counted(), 90);
    // Said once, and once more when it is over: no address, no text of the error.
    assert.deepEqual(said, [
      'the counts of Traefik: not read',
      'the counts of Traefik: read again',
    ]);
  });

  it('after more than 10 minutes, what came in between is unknown', async () => {
    const { traffic, pass, counted } = runner();
    await traffic.tick();
    await pass(500, 10);
    assert.equal(await counted(), 500);
    await pass(500, 11);
    assert.equal(await counted(), 500);
  });

  it('a slow reading is not doubled, and a minute is read once', async () => {
    const { traffic, pass, counted } = runner();
    await traffic.tick();
    await pass(30);
    await traffic.tick();
    await Promise.all([pass(30), traffic.tick()]);
    assert.equal(await counted(), 60);
    const [{ read }] = (await traffic.answer()).hours;
    assert.equal(read, 2);
  });

  it('never throws: a load that fails leaves the counts, a file that fails is said', async () => {
    const { state, said, traffic, pass, counted } = runner();
    await traffic.tick();
    state.load = false;
    await pass(30);
    assert.equal(await counted(), 30);
    assert.deepEqual(said, ['the memory of the server: not read', 'the containers: not read']);
    const nowhere = runner(fileURLToPath(import.meta.url));
    await nowhere.traffic.tick();
    await nowhere.pass(1);
    assert.equal(nowhere.said.filter((line) => line === 'its file: not read').length, 1);
  });
});

describe('a deploy', () => {
  it('that ended in the middle of a minute ran in that minute too', async () => {
    const { state, traffic, pass } = runner();
    state.cpu = 5;
    await traffic.tick();
    Object.assign(state, { cpu: 97, marked: true });
    await pass(100);
    // It ends at 20 seconds of this minute: the reading at its end sees no deploy.
    state.marked = false;
    await pass(100);
    state.cpu = 12;
    await pass(100);
    const [hour] = (await traffic.answer()).hours;
    assert.deepEqual([hour.marked, hour.cpu], [2, 12]);
  });

  it('during which Traefik did not answer leaves its requests to a marked minute', async () => {
    const { state, traffic, pass, counted } = runner();
    await traffic.tick();
    Object.assign(state, { cpu: 97, marked: true, traefik: false });
    await pass(100);
    state.marked = false;
    await pass(100);
    await pass(100);
    // These 400 requests are the deploy's too.
    state.traefik = true;
    await pass(100);
    assert.equal((await traffic.answer()).hours[0].marked, 4);
    assert.equal(await counted(), 400);
    await pass(100);
    assert.equal((await traffic.answer()).hours[0].marked, 4);
  });

  it('or a restore of this runner marks the minute, and no other job does', async () => {
    const job = (kind, status) => [
      { kind: 'backup', status: 'running' },
      { kind, status },
    ];
    const no = async () => false;
    assert.equal(await jobRuns(job('restore', 'running'), no), true);
    assert.equal(await jobRuns(job('restore', 'success'), no), false);
    assert.equal(await jobRuns([], no), false);
    assert.equal(await jobRuns([], async () => true), true);
  });
});

describe('the strain now', () => {
  it('opens at the tenth minute, closes 30 minutes after, and survives a new runner', async () => {
    const { state, traffic, pass, rootDir } = runner();
    state.cpu = 99;
    for (let n = 0; n < 9; n += 1) await pass();
    assert.equal((await traffic.now()).strain, null);
    await pass();
    const { strain } = await traffic.now();
    assert.deepEqual(
      [strain.minutes, strain.reasons, strain.to],
      [10, ['processor'], isoOf(state.at)],
    );
    const next = runner(rootDir);
    next.state.at = state.at + 29;
    assert.equal((await next.traffic.now()).strain.minutes, 10);
    next.state.at = state.at + 30;
    assert.equal((await next.traffic.now()).strain, null);
  });

  it('is none while a deploy or a restore runs', async () => {
    const { state, traffic, pass } = runner();
    Object.assign(state, { cpu: 99, marked: true });
    for (let n = 0; n < 20; n += 1) await pass();
    assert.equal((await traffic.now()).strain, null);
    assert.equal((await traffic.answer()).hours[0].cpu, null);
  });
});
