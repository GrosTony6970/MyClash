/**
 * The outside view (ops dashboard slice 3b, ruling 1030): the daily cloud run looks up each public
 * name and calls it over HTTPS from outside the VPS, so a deleted DNS record or a dead site shows
 * on the map although the certificate check (inside Docker) stays green. Every network call here
 * is a fake: a test never calls production.
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import tls from 'node:tls';
import { describe, it } from 'node:test';
import { buildSnapshot } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';
import {
  DOMAIN,
  checkName,
  guardedOutsideView,
  letLateNetworkErrorsPass,
  liveDeps,
  outsideView,
  publicNames,
  requestOptions,
  sendRequest,
} from '../.claude/skills/myclash-ops/outside-view.mjs';

const TOPOLOGY = JSON.parse(
  readFileSync('.claude/skills/myclash-ops/dashboard/topology.json', 'utf8'),
);
const PEM = '-----BEGIN CERTIFICATE-----\nstaging\n-----END CERTIFICATE-----\n';
const ADDRESS = '203.0.113.7';

/** Fakes: a lookup that finds the address, a request that answers 200 from a staging certificate. */
const deps = (over = {}) => ({
  lookup: async () => [{ address: ADDRESS, family: 4 }],
  request: async () => ({ status: 200, issuer: '(STAGING) Pretend Pear X1' }),
  now: (() => {
    let t = 1_000;
    return () => (t += 250);
  })(),
  ...over,
});
const proxyRefusal = (code) =>
  Object.assign(new Error(`Failed to establish tunnel: HTTP/1.1 ${code}`), {
    code: 'ERR_PROXY_TUNNEL',
  });

describe('the names', () => {
  it("takes every public name from the map's hosts, the bare domain included", () => {
    const names = publicNames(TOPOLOGY, 'example.test');
    assert.deepEqual(names.map((n) => `${n.box} ${n.name}`).toSorted(), [
      'api api.example.test',
      'supabase-studio studio.example.test',
      'traefik traefik.example.test',
      'web-admin admin.example.test',
      'web-marketing example.test',
      'web-marketing www.example.test',
      'web-public app.example.test',
      'web-staff staff.example.test',
    ]);
  });

  it("is the door's domain", () => {
    assert.equal(DOMAIN, 'myclash.fr');
  });
});

describe('checkName', () => {
  it('keeps the addresses, the status, the time and whether the issuer is staging', async () => {
    const result = await checkName({ name: 'app.example.test', box: 'web-public' }, deps());
    assert.deepEqual(result, {
      name: 'app.example.test',
      box: 'web-public',
      addresses: [ADDRESS],
      dns: 'ok',
      status: 200,
      ms: 250,
      staging: true,
      error: null,
      proxyStatus: null,
    });
    const real = await checkName(
      { name: 'app.example.test', box: 'web-public' },
      deps({ request: async () => ({ status: 301, issuer: "Let's Encrypt R11" }) }),
    );
    assert.equal(real.staging, false);
    assert.equal(real.status, 301);
  });

  it("tells the proxy's refusal (403) from a name that does not answer (502)", async () => {
    const name = { name: 'example.test', box: 'web-marketing' };
    const lookup = async () => {
      throw Object.assign(new Error('nope'), { code: 'ENOTFOUND' });
    };
    const refused = await checkName(
      name,
      deps({ lookup, request: async () => ({ error: proxyRefusal(403) }) }),
    );
    assert.equal(refused.dns, 'ENOTFOUND');
    assert.deepEqual(refused.addresses, []);
    assert.equal(refused.error, 'ERR_PROXY_TUNNEL');
    assert.equal(refused.proxyStatus, 403);
    assert.equal(refused.status, null);
    const dead = await checkName(
      name,
      deps({ request: async () => ({ error: proxyRefusal(502) }) }),
    );
    assert.equal(dead.proxyStatus, 502);
  });

  it('keeps the code of a certificate error or a timeout, never its text', async () => {
    const name = { name: 'app.example.test', box: 'web-public' };
    const cert = Object.assign(new Error('unable to get issuer, see https://x'), {
      code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    });
    const bad = await checkName(name, deps({ request: async () => ({ error: cert }) }));
    assert.equal(bad.error, 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY');
    assert.equal(bad.proxyStatus, null);
    assert.ok(!JSON.stringify(bad).includes('https://x'));
    const slow = Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
    assert.equal(
      (await checkName(name, deps({ request: async () => ({ error: slow }) }))).error,
      'ETIMEDOUT',
    );
  });

  it('asks each name on its own, and never throws', async () => {
    const view = await outsideView(publicNames(TOPOLOGY, 'example.test'), {
      ...deps(),
      request: async (options) => {
        if (options.hostname === 'staff.example.test') throw new Error('boom');
        return { status: 200, issuer: 'x' };
      },
      clock: () => '2026-12-16T05:10:00Z',
    });
    assert.equal(view.checkedAt, '2026-12-16T05:10:00Z');
    assert.equal(view.names.length, 8);
    assert.equal(view.names.find((n) => n.name === 'staff.example.test').error, 'failed');
    assert.equal(view.names.find((n) => n.name === 'app.example.test').status, 200);
  });
});

describe('the guards', () => {
  it('sends each name exactly the options requestOptions builds, with the staging root', async () => {
    const sent = [];
    await checkName(
      { name: 'app.example.test', box: 'web-public' },
      deps({
        pem: PEM,
        request: async (options) => (sent.push(options), { status: 200, issuer: 'x' }),
      }),
    );
    assert.deepEqual(sent, [requestOptions('app.example.test', PEM)]);
  });

  it('calls an issuer it could not read unknown, never trusted', async () => {
    const name = { name: 'app.example.test', box: 'web-public' };
    const result = await checkName(
      name,
      deps({ request: async () => ({ status: 200, issuer: null }) }),
    );
    assert.equal(result.staging, null);
  });

  it('gives "failed" for a view that throws, never answers, or cannot build its roads', async () => {
    const names = publicNames(TOPOLOGY, 'example.test');
    const throwing = () => ({
      ...deps(),
      clock: () => {
        throw new Error('no clock');
      },
    });
    assert.equal(await guardedOutsideView(names, throwing), 'failed');
    const never = () => ({ ...deps(), lookup: () => new Promise(() => {}) });
    // A view with no deadline never answers: the race reads that as `hung`, never a hang of the test.
    const hung = new Promise((resolve) => setTimeout(() => resolve('hung'), 500));
    assert.equal(await Promise.race([guardedOutsideView(names, never, 50), hung]), 'failed');
    const noRoot = () => {
      throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    };
    assert.equal(await guardedOutsideView(names, noRoot), 'failed');
    const good = await guardedOutsideView(names, () => ({ ...deps(), clock: () => 't' }));
    assert.equal(good.names.length, 8);
  });

  it('lets a late network error pass, and any other stray error still crash the run', () => {
    const proc = new EventEmitter();
    letLateNetworkErrorsPass(proc);
    assert.equal(proc.listenerCount('uncaughtException'), 1);
    proc.emit('uncaughtException', Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    assert.throws(() => proc.emit('uncaughtException', new TypeError('a bug')), TypeError);
  });

  it("asks the system's resolver for every address of a name, and keeps the staging root", async () => {
    const live = liveDeps(PEM);
    assert.equal(live.pem, PEM);
    const found = await live.lookup('localhost');
    assert.ok(Array.isArray(found) && found.every((a) => typeof a.address === 'string'));
  });

  it('starts the builder again through the proxy before it calls anyone', () => {
    const source = readFileSync('.claude/skills/myclash-ops/dashboard-snapshot.mjs', 'utf8');
    assert.match(source, /process\.exitCode = relaunchThroughProxy\(\) \?\? \(await main\(/u);
    assert.match(source, /letLateNetworkErrorsPass\(\);/u);
  });
});

describe('the request', () => {
  it('is a plain GET of / with the check on, no key, and the trust the door uses', () => {
    const options = requestOptions('app.example.test', PEM);
    assert.equal(options.hostname, 'app.example.test');
    assert.equal(options.port, 443);
    assert.equal(options.method, 'GET');
    assert.equal(options.path, '/');
    assert.equal(options.rejectUnauthorized, true);
    assert.deepEqual(options.ca, [...tls.rootCertificates, PEM]);
    assert.deepEqual(options.headers, { 'user-agent': 'myclash-ops-outside-view' });
    assert.equal(options.timeout, 10_000);
  });

  it('answers once and does not crash when the socket fails after the request did', async () => {
    const req = new EventEmitter();
    const socket = new EventEmitter();
    // As in the probe: the socket fails a moment after the request did. With no handler on the
    // socket, that error is thrown out of the event loop and the run dies.
    let reset = false;
    req.end = () => {
      req.emit('socket', socket);
      req.emit('error', proxyRefusal(403));
      setImmediate(() => {
        socket.emit('error', Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
        reset = true;
      });
    };
    req.destroy = () => {};
    const answer = await sendRequest({ hostname: 'x' }, () => req);
    assert.equal(answer.error.code, 'ERR_PROXY_TUNNEL');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reset, true);
  });

  it("reads the status and the issuer's name, and drains the body", async () => {
    const req = new EventEmitter();
    let drained = false;
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      socket: { getPeerCertificate: () => ({ issuer: { CN: '(STAGING) Pretend Pear X1' } }) },
      resume: () => {
        drained = true;
        res.emit('end');
      },
    });
    let onResponse;
    req.end = () => onResponse(res);
    req.destroy = () => {};
    const hung = new Promise((resolve) => setTimeout(() => resolve('hung'), 500));
    const answer = await Promise.race([
      sendRequest({ hostname: 'x' }, (_options, cb) => {
        onResponse = cb;
        return req;
      }),
      hung,
    ]);
    assert.deepEqual(answer, { status: 200, issuer: '(STAGING) Pretend Pear X1' });
    assert.equal(drained, true);
  });

  it('cuts a call that takes too long', async () => {
    const req = new EventEmitter();
    req.end = () => req.emit('timeout');
    req.destroy = (error) => req.emit('error', error);
    // A call never cut never answers: the race reads that as `hung`, never a hang of the test.
    const hung = new Promise((resolve) =>
      setTimeout(() => resolve({ error: { code: 'hung' } }), 500),
    );
    const answer = await Promise.race([sendRequest({ hostname: 'x' }, () => req), hung]);
    assert.equal(answer.error.code, 'ETIMEDOUT');
  });
});

describe("the snapshot's outside part", () => {
  const { about: _about, ...ROUND } = JSON.parse(
    readFileSync('scripts/fixtures/ops-dashboard-round.json', 'utf8'),
  );
  const build = (outside) =>
    buildSnapshot(ROUND, {
      type: 'daily',
      subject: 's',
      builtAt: '2026-12-16T05:10:00Z',
      behindMain: 0,
      logServices: [],
      restartable: new Set(),
      topology: TOPOLOGY,
      outside,
    }).outside;

  it('copies each name field by field, and nothing else', () => {
    const part = build({
      checkedAt: '2026-12-16T05:10:00Z',
      surprise: 1,
      names: [
        {
          name: 'app.example.test',
          box: 'web-public',
          addresses: [
            ADDRESS,
            '2001:db8::1',
            'not an address',
            7,
            '203.0.113.8',
            '203.0.113.9',
            '203.0.113.10',
          ],
          dns: 'ok',
          status: 200,
          ms: 250,
          staging: true,
          error: null,
          proxyStatus: null,
          body: '<html>secret</html>',
        },
        { name: 'Bad Name!', box: 'web admin', dns: 'a b', status: '200', proxyStatus: 418 },
      ],
    });
    assert.deepEqual(part, {
      read: 'ok',
      checkedAt: '2026-12-16T05:10:00Z',
      names: [
        {
          name: 'app.example.test',
          box: 'web-public',
          addresses: [ADDRESS, '2001:db8::1', '203.0.113.8', '203.0.113.9'],
          dns: 'ok',
          status: 200,
          ms: 250,
          staging: true,
          error: null,
          proxyStatus: null,
        },
        {
          name: null,
          box: null,
          addresses: [],
          dns: null,
          status: null,
          ms: null,
          staging: null,
          error: null,
          proxyStatus: null,
        },
      ],
    });
  });

  it('holds every field the page reads, under the name the page reads it by', () => {
    const page = readFileSync('.claude/skills/myclash-ops/dashboard/index.html', 'utf8');
    const part = build({ checkedAt: 'x', names: [{ name: 'a.example.test', box: 'api' }] });
    for (const field of [
      'addresses',
      'dns',
      'status',
      'ms',
      'staging',
      'error',
      'proxyStatus',
      'box',
      'name',
    ]) {
      assert.ok(field in part.names[0], `${field} is not in the part`);
      assert.ok(page.includes(`n.${field}`), `${field} is not read by the page`);
    }
    assert.ok(page.includes('s.outside.names'));
  });

  it('says "off" when the run was told not to call, and "failed" with no result', () => {
    assert.deepEqual(build('off'), { read: 'off' });
    assert.deepEqual(build(undefined), { read: 'failed' });
    assert.deepEqual(build({ names: 'x' }), { read: 'failed' });
  });
});
