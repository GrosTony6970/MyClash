/**
 * The outside view (ops dashboard spec, slice 3b, ruling 1030): each public name looked up and
 * called over HTTPS from outside the VPS, by the cloud run, so the dashboard sees what a visitor
 * sees. The certificate check of the API dials Traefik inside the Docker network with each name as
 * SNI: a deleted DNS record leaves it green. This call goes the visitor's way.
 *
 * `dashboard-snapshot.mjs` runs it beside the commit count and hands the result to
 * `buildSnapshot`, which copies it field by field. It never throws: a name that fails keeps its
 * error's code word, never its text.
 *
 * What the cloud's network lets through (probes, 2026-12-16): its DNS resolves only the names the
 * environment's allow-list names, so `dns.lookup` answers `ENOTFOUND` for any other; the HTTPS call
 * goes through the proxy (`NODE_USE_ENV_PROXY=1`, see `env-proxy.mjs`), which answers its own 403
 * for a name the list does not allow and 502 for one that does not resolve or answer:
 * `ERR_PROXY_TUNNEL`, the status in its message. A dropped tunnel can also raise `ECONNRESET` on
 * the socket after the request's own error: unhandled, it killed the probe, so the socket gets a
 * handler too.
 *
 * The trust is the door's (`door.mjs`): Node's Mozilla roots plus the one Let's Encrypt staging
 * root beside this file, with the check on. A certificate neither vouches for fails with its TLS
 * code. Nothing is sent but `GET /` and a user agent: no key, no cookie; a redirect is not
 * followed.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import https from 'node:https';
import tls from 'node:tls';
import { DOOR_HOST } from './door.mjs';

/** The stack's domain: the door's name without its first label. */
export const DOMAIN = DOOR_HOST.slice(DOOR_HOST.indexOf('.') + 1);
export const CALL_TIMEOUT_MS = 10_000;
const CODE = /^[A-Z][A-Z0-9_]{1,40}$/u;
const PROXY_STATUS = /\b(403|502)\b/u;

/** Each public name of the map (`topology.json`'s `hosts`; `@` is the bare domain), with its box. */
export function publicNames(topology, domain) {
  return topology.boxes.flatMap((box) =>
    (box.hosts ?? []).map((host) => ({
      name: host === '@' ? domain : `${host}.${domain}`,
      box: box.id,
    })),
  );
}

/** The HTTPS call for one name: a plain `GET /` with the check on and the door's trust. */
export function requestOptions(name, stagingPem) {
  return {
    hostname: name,
    port: 443,
    path: '/',
    method: 'GET',
    headers: { 'user-agent': 'myclash-ops-outside-view' },
    ca: [...tls.rootCertificates, stagingPem],
    // Set, not left to the default: NODE_TLS_REJECT_UNAUTHORIZED=0 cannot turn it off here.
    rejectUnauthorized: true,
    timeout: CALL_TIMEOUT_MS,
  };
}

/**
 * One call: `{ status, issuer }` or `{ error }`, once. The body is drained, never read. The socket
 * gets its own error handler: a tunnel the proxy drops can fail it after the request failed.
 */
export function sendRequest(options, request = https.request) {
  return new Promise((resolve) => {
    let done = false;
    const settle = (answer) => {
      if (done) return;
      done = true;
      resolve(answer);
    };
    const req = request(options, (res) => {
      const issuer = res.socket?.getPeerCertificate?.()?.issuer;
      res.on('end', () =>
        settle({ status: res.statusCode, issuer: issuer?.CN ?? issuer?.O ?? null }),
      );
      res.on('error', (error) => settle({ error }));
      res.resume();
    });
    req.on('socket', (socket) => socket.on('error', (error) => settle({ error })));
    req.on('timeout', () =>
      req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })),
    );
    req.on('error', (error) => settle({ error }));
    req.end();
  });
}

const codeOf = (error) => (CODE.test(error?.code ?? '') ? error.code : 'failed');

/** One name, looked up then called. `deps`: `lookup(name)`, `request(options)`, `now()`, `pem`. */
export async function checkName({ name, box }, deps) {
  let addresses = [];
  let dns = 'ok';
  try {
    addresses = (await deps.lookup(name)).map((a) => a.address);
  } catch (error) {
    dns = codeOf(error);
  }
  const start = deps.now();
  let answer;
  try {
    answer = await deps.request(requestOptions(name, deps.pem ?? ''));
  } catch (error) {
    answer = { error };
  }
  const ms = deps.now() - start;
  if (answer.error) {
    const code = codeOf(answer.error);
    const proxy =
      code === 'ERR_PROXY_TUNNEL' ? PROXY_STATUS.exec(String(answer.error.message)) : null;
    return {
      name,
      box,
      addresses,
      dns,
      status: null,
      ms,
      staging: null,
      error: code,
      proxyStatus: proxy ? Number(proxy[1]) : null,
    };
  }
  return {
    name,
    box,
    addresses,
    dns,
    status: answer.status,
    ms,
    // No issuer read: unknown, never "trusted".
    staging: typeof answer.issuer === 'string' ? /STAGING/u.test(answer.issuer) : null,
    error: null,
    proxyStatus: null,
  };
}

/** Every name at once. */
export async function outsideView(names, deps) {
  const results = await Promise.all(names.map((n) => checkName(n, deps)));
  return { checkedAt: deps.clock(), names: results };
}

/** The whole view's limit: a lookup has no timeout of its own, and the proxy's tunnel may not. */
export const VIEW_DEADLINE_MS = 45_000;
/** The codes of a network error, the only ones a stray socket error may carry and be let pass. */
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ERR_PROXY_TUNNEL',
]);

/**
 * A network error no listener holds any more (a tunnel the proxy drops after its request failed)
 * must not kill the run before it writes its snapshot. Any other stray error still does: it is
 * thrown again, and the run crashes as it did before.
 */
export function letLateNetworkErrorsPass(proc = process) {
  proc.on('uncaughtException', (error) => {
    if (!NETWORK_CODES.has(error?.code)) throw error;
  });
}

/**
 * The outside view, or `failed`: a throw, a missing staging root, or no answer within the deadline.
 * Its failure blanks only its own part of the snapshot, never the snapshot.
 */
export async function guardedOutsideView(names, makeDeps, deadlineMs = VIEW_DEADLINE_MS) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve('failed'), deadlineMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([outsideView(names, makeDeps()), late]);
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}

/** The real roads: the system's resolver, Node's HTTPS (through the proxy the run sets), its clock. */
export function liveDeps(stagingPem) {
  return {
    lookup: (name) => dnsLookup(name, { all: true }),
    request: (options) => sendRequest(options),
    now: () => Date.now(),
    clock: () => new Date().toISOString().replace(/\.\d+Z$/u, 'Z'),
    pem: stagingPem,
  };
}
