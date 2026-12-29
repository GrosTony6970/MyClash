/**
 * Requests by site from Traefik's counters (ops dashboard slice 8, ruling 1637). The text is the pinned
 * Traefik's own, 2026-12-24: 9 pages (2 slow), 13 calls of the API (3 slow uploads, 1 error), 2 of
 * Studio, 3 for a name we do not have, 6 redirects, a websocket and an event stream.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { SITES, SITE_OF_ROUTER, countsBetween, parseMetrics } from './traffic-counts.mjs';

const TEXT = readFileSync(new URL('./traffic-metrics.fixture.txt', import.meta.url), 'utf8');
const STARTED = 1.79810146676e9;
const NOTHING = { startedAt: STARTED, series: new Map() };
const counts = (requests, gets, slow, errors) => ({ requests, gets, slow, errors });
const ZERO = counts(0, 0, 0, 0);
const PUBLIC =
  'traefik_router_requests_total{code="200",method="GET",protocol="http",router="myclash-public@file",service="back@file"}';
const ENTRY =
  'traefik_entrypoint_requests_total{code="200",entrypoint="websecure",method="GET",protocol="http"}';
const change = (...pairs) => {
  let text = TEXT;
  for (const [from, to] of pairs) {
    assert.equal(text.split(from).length, 2, from);
    text = text.replace(from, () => to);
  }
  return parseMetrics(text);
};

describe('Traefik’s counters', () => {
  it('count by site: a slow upload and an event stream are not slow answers, a websocket is not there', () => {
    assert.deepEqual(countsBetween(NOTHING, parseMetrics(TEXT)), {
      public: counts(10, 9, 2, 0),
      api: counts(13, 10, 0, 1),
      admin: ZERO,
      staff: ZERO,
      marketing: ZERO,
      other: counts(5, 5, 0, 0),
    });
  });

  it('count the calls of Claude’s connector, which asks for an event stream: never slow', () => {
    const calls = [
      ['200', 4],
      ['502', 1],
    ].flatMap(([code, n]) =>
      [
        ['entrypoint', `code="${code}",entrypoint="websecure",method="POST",protocol="sse"`],
        ['router', `code="${code}",method="POST",protocol="sse",router="myclash-api@docker"`],
      ].flatMap(([kind, labels]) => [
        `traefik_${kind}_requests_total{${labels}} ${n}`,
        `traefik_${kind}_request_duration_seconds_bucket{${labels},le="1"} 0`,
        `traefik_${kind}_request_duration_seconds_count{${labels}} ${n}`,
      ]),
    );
    const { api, other } = countsBetween(
      parseMetrics(TEXT),
      parseMetrics(`${TEXT}${calls.join('\n')}\n`),
    );
    assert.deepEqual([api, other], [counts(5, 0, 0, 1), ZERO]);
  });

  it('leave out what came by another door: the redirect, and our own readings', () => {
    const [line] = TEXT.split('\n').filter((one) => one.startsWith(ENTRY));
    const others = ['web', 'traefik'].map((name) => line.replace('websecure', name));
    const more = parseMetrics(`${TEXT}${others.join('\n')}\n`);
    assert.deepEqual(countsBetween(NOTHING, more), countsBetween(NOTHING, parseMetrics(TEXT)));
  });

  it('tell what came between two readings', () => {
    const before = parseMetrics(TEXT);
    const same = countsBetween(before, parseMetrics(TEXT));
    for (const site of SITES) assert.deepEqual(same[site], ZERO, site);
    const after = change([`${PUBLIC} 9`, `${PUBLIC} 12`], [`${ENTRY} 20`, `${ENTRY} 24`]);
    const { public: pages, other } = countsBetween(before, after);
    assert.deepEqual([pages.requests, other.requests], [3, 1]);
  });

  it('all start again from 0 when Traefik restarted, even one that is not smaller', () => {
    const before = parseMetrics(TEXT);
    const again = change([
      'process_start_time_seconds 1.7981',
      'process_start_time_seconds 1.7982',
    ]);
    assert.deepEqual(countsBetween(before, again), countsBetween(NOTHING, before));
  });

  it('start again from 0 when Traefik dropped a router and took it back', () => {
    const before = parseMetrics(TEXT);
    const smaller = countsBetween(before, change([`${PUBLIC} 9`, `${PUBLIC} 4`]));
    assert.equal(smaller.public.requests, 4);
    const without = change([`${PUBLIC} 9\n`, '']);
    assert.equal(countsBetween(before, without).public.requests, 0);
    assert.equal(countsBetween(without, before).public.requests, 9);
  });

  it('never go under 0 when a router is ahead of the entrypoint', () => {
    const ahead = change([`${PUBLIC} 9`, `${PUBLIC} 40`]);
    assert.equal(countsBetween(NOTHING, ahead).other.requests, 0);
  });

  it('are refused when the text is not whole', () => {
    for (const text of [
      '',
      '<html>',
      TEXT.slice(0, -40),
      TEXT.replace(/^traefik_config.*\n/mu, ''),
      TEXT.replace(/^process_start.*\n/mu, ''),
    ])
      assert.throws(() => parseMetrics(text), /not Traefik/u);
    // A Traefik that served nothing yet is whole.
    const empty = 'process_start_time_seconds 1.7e+09\ntraefik_config_reloads_total 1\n';
    assert.deepEqual(parseMetrics(empty), { startedAt: 1.7e9, series: new Map() });
  });

  it('place every router of the compose file, and no other', () => {
    const compose = readFileSync(new URL('../docker-compose.prod.yml', import.meta.url), 'utf8');
    const routers = [...compose.matchAll(/traefik\.http\.routers\.([a-z-]+)\.rule=/gu)];
    assert.deepEqual(
      Object.keys(SITE_OF_ROUTER).sort(),
      [...new Set(routers.map((match) => match[1]))].sort(),
    );
    for (const site of Object.values(SITE_OF_ROUTER)) assert.ok(SITES.includes(site), site);
  });

  it('leave no name of a router and no path in what is answered', () => {
    const answer = JSON.stringify(countsBetween(NOTHING, parseMetrics(TEXT)));
    assert.doesNotMatch(answer, /myclash|@|\//u);
  });
});
