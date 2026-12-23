import { createECDH, createPublicKey, randomBytes, verify } from 'node:crypto';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as webPush from 'web-push';
import { WebPushSender } from './notification-scheduler.worker';

// The REAL web-push runs here, with `https.request` replaced by a recorder: a phone alert that
// leaves unsigned, or in the clear, is refused by the push service, and no other test sees it
// (they replace the whole sender).

interface Sent {
  options: https.RequestOptions;
  body: Buffer;
}

/** `https.request`, answering `statusCode` and keeping what was sent. */
function recordRequests(statusCode: number): Sent[] {
  const sent: Sent[] = [];
  vi.spyOn(https, 'request').mockImplementation(((
    options: https.RequestOptions,
    onResponse: (response: EventEmitter) => void,
  ) => {
    const chunks: Buffer[] = [];
    const request = Object.assign(new EventEmitter(), {
      write: (chunk: Buffer) => chunks.push(chunk),
      end: () => {
        sent.push({ options, body: Buffer.concat(chunks) });
        const response = Object.assign(new EventEmitter(), { statusCode, headers: {} });
        onResponse(response);
        response.emit('end');
      },
    });
    return request;
  }) as never);
  return sent;
}

function phone() {
  const keys = createECDH('prime256v1');
  keys.generateKeys();
  return {
    endpoint: 'https://push.example/anna-phone',
    keys: {
      p256dh: keys.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  };
}

const PAYLOAD = { title: 'Your bout starts soon', body: 'Ring 2.', url: '/notifications' };
const vapid = webPush.generateVAPIDKeys();
const sender = () =>
  new WebPushSender(
    new ConfigService({
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:ops@example.org',
    }),
  );

afterEach(() => vi.restoreAllMocks());

describe('WebPushSender on the wire', () => {
  it('signs the alert with our VAPID key and encrypts its text', async () => {
    const sent = recordRequests(201);

    await sender().send(phone(), PAYLOAD);

    expect(sent).toHaveLength(1);
    const { options, body } = sent[0]!;
    expect(options).toMatchObject({
      method: 'POST',
      hostname: 'push.example',
      path: '/anna-phone',
    });
    const headers = options.headers as Record<string, string>;
    expect(headers['Content-Encoding']).toBe('aes128gcm');
    expect(body.length).toBeGreaterThan(0);
    expect(body.toString('utf8')).not.toContain('Your bout');

    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.Authorization ?? '') ?? [];
    expect(key).toBe(vapid.publicKey);
    const [head, claims, signature] = token!.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
      aud: 'https://push.example',
      sub: 'mailto:ops@example.org',
    });
    const point = Buffer.from(vapid.publicKey, 'base64url');
    const publicKey = createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: point.subarray(1, 33).toString('base64url'),
        y: point.subarray(33).toString('base64url'),
      },
    });
    const signed = verify(
      'sha256',
      Buffer.from(`${head}.${claims}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    );
    expect(signed).toBe(true);
  });

  // push-delivery.ts reads `statusCode` off the error to drop a dead address.
  it('throws with the status of a refusal on the error', async () => {
    recordRequests(410);

    await expect(sender().send(phone(), PAYLOAD)).rejects.toMatchObject({ statusCode: 410 });
  });
});
