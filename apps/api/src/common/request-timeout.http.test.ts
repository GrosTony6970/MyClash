import Fastify, { type FastifyInstance } from 'fastify';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { API_REQUEST_TIMEOUT_MS, fastifyAdapterOptions } from './fastify-adapter-options';

/**
 * A request whose body stops arriving is dropped (ruling 1383, GHSA-5jx6-q7gq-p2vm). A real
 * Fastify server built from the API's own options, on a local port, with a short timeout handed in:
 * Node checks open requests every `connectionsCheckingInterval` (30 s by default), so the test
 * checks every 50 ms. Node cuts a request at `requestTimeout` only while `headersTimeout` is not
 * above it (Node 26, probed: 1 s against the default 60 s never fired). Production keeps Node's
 * 60 s under 120 s; the probe sets its own under its 1 s.
 */

const SHORT_TIMEOUT_MS = 1000;
const BODY = 'probe-marker-body-'.repeat(8);

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function startProbe(): Promise<number> {
  app = Fastify({
    ...fastifyAdapterOptions({ logger: false, requestTimeout: SHORT_TIMEOUT_MS }),
    http: { connectionsCheckingInterval: 50, headersTimeout: SHORT_TIMEOUT_MS / 2 },
  });
  app.post('/probe', async (request) => ({ bytes: String(request.body).length }));
  await app.listen({ port: 0, host: '127.0.0.1' });
  return (app.server.address() as net.AddressInfo).port;
}

interface Answer {
  status: number;
  body: string;
  /** From the request's first byte to the server closing the connection. */
  elapsedMs: number;
}

/** Sends the headers and the body's pieces, one every `gapMs`, then reads until the server closes. */
function send(port: number, pieces: string[], gapMs: number): Promise<Answer> {
  const head =
    'POST /probe HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: text/plain\r\n' +
    `Content-Length: ${Buffer.byteLength(BODY)}\r\nConnection: close\r\n\r\n`;
  return new Promise((resolve, reject) => {
    let text = '';
    const started = Date.now();
    const timers: NodeJS.Timeout[] = [];
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(head);
      pieces.forEach((piece, i) => {
        timers.push(setTimeout(() => socket.writable && socket.write(piece), gapMs * (i + 1)));
      });
    });
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => (text += chunk));
    socket.on('error', reject);
    socket.on('close', () => {
      timers.forEach(clearTimeout);
      const split = text.indexOf('\r\n\r\n');
      resolve({
        status: Number(text.slice(0, split).split(' ')[1]),
        body: text.slice(split + 4),
        elapsedMs: Date.now() - started,
      });
    });
  });
}

describe('the API drops a request whose body never finishes (ruling 1383)', () => {
  it('production waits 120 s for a whole request, on the server itself', async () => {
    expect(API_REQUEST_TIMEOUT_MS).toBe(120_000);
    app = Fastify(fastifyAdapterOptions({ logger: false }));
    await app.ready();
    expect(app.server.requestTimeout).toBe(120_000);
    // Node's own headers timeout stays under it, or the request timeout never fires.
    expect(app.server.headersTimeout).toBe(60_000);
  });

  it('a body that stops halfway is answered 408 and closed after the timeout', async () => {
    const port = await startProbe();
    const answer = await send(port, [BODY.slice(0, BODY.length / 2)], 50);
    expect(answer.status).toBe(408);
    expect(JSON.parse(answer.body)).toEqual({
      error: 'Request Timeout',
      message: 'Client Timeout',
      statusCode: 408,
    });
    expect(answer.elapsedMs).toBeGreaterThanOrEqual(SHORT_TIMEOUT_MS);
    expect(answer.elapsedMs).toBeLessThan(SHORT_TIMEOUT_MS + 2000);
  });

  it('a slow body that finishes before the timeout is read whole', async () => {
    const port = await startProbe();
    // Eight pieces 60 ms apart: about half the timeout, across several checks.
    const pieces = Array.from({ length: 8 }, (_, i) =>
      BODY.slice((i * BODY.length) / 8, ((i + 1) * BODY.length) / 8),
    );
    const answer = await send(port, pieces, 60);
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toEqual({ bytes: BODY.length });
  });
});
