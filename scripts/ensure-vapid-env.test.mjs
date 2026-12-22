import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createECDH } from 'node:crypto';
import { ensureVapidEnv, generateVapidKeys } from './ensure-vapid-env.mjs';

const bytesOf = (key) => Buffer.from(key, 'base64url');
const keyText = (buffer) => buffer.toString('base64url');

/** A .env in a fresh folder holding `lines`; returns its path. */
async function envWith(lines) {
  const dir = await mkdtemp(path.join(tmpdir(), 'myclash-vapid-'));
  const envPath = path.join(dir, '.env');
  await writeFile(envPath, lines.join('\n'));
  return envPath;
}

/** A real pair whose private key is shorter than 32 bytes, as about 1 key in 200 is. */
function shortPair() {
  for (;;) {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const raw = ecdh.getPrivateKey();
    if (raw.length < 32) return { ecdh, raw };
  }
}

// The push library refuses a private key that is not 32 bytes, on every send. Node's
// getPrivateKey() drops the leading zero bytes, so about 1 key in 200 came out short: that install
// sent no notification, ever (old-code review finding G3).
test('the real generator always gives a 32-byte private key and a 65-byte public key', () => {
  for (let i = 0; i < 2000; i += 1) {
    const { publicKey, privateKey } = generateVapidKeys();
    assert.equal(bytesOf(privateKey).length, 32);
    assert.equal(bytesOf(publicKey).length, 65);
  }
});

test('a short private key already in .env is padded: the same key, so devices keep receiving', async () => {
  const { ecdh, raw } = shortPair();
  const publicKey = keyText(ecdh.getPublicKey());
  const envPath = await envWith([
    `VAPID_PUBLIC_KEY=${publicKey}`,
    `VAPID_PRIVATE_KEY=${keyText(raw)}`,
    'VAPID_SUBJECT=mailto:push@example.com',
    '',
  ]);

  const result = await ensureVapidEnv(envPath, 'webmaster@example.com', {
    generateKeys: () => assert.fail('a short key is repaired, not replaced'),
  });

  const padded = bytesOf(result.privateKey);
  assert.equal(padded.length, 32);
  assert.deepEqual(padded.subarray(32 - raw.length), raw);
  assert.equal(result.publicKey, publicKey);
  assert.equal(result.generated, false);
  assert.equal(result.repaired, true);
  assert.match(
    await readFile(envPath, 'utf8'),
    new RegExp(`^VAPID_PRIVATE_KEY=${result.privateKey}$`, 'm'),
  );
});

test('a missing public key is derived from the private key, not replaced with a new pair', async () => {
  const { publicKey, privateKey } = generateVapidKeys();
  const envPath = await envWith(['VAPID_PUBLIC_KEY=', `VAPID_PRIVATE_KEY=${privateKey}`, '']);

  const result = await ensureVapidEnv(envPath, 'webmaster@example.com', {
    generateKeys: () => assert.fail('a private key alone is enough to rebuild the pair'),
  });

  assert.equal(result.publicKey, publicKey);
  assert.equal(result.privateKey, privateKey);
  assert.equal(result.generated, false);
  assert.equal(result.repaired, true);
});

test('a repair says so, and a short key matches a quoted public key', async () => {
  const { ecdh, raw } = shortPair();
  const envPath = await envWith([
    `VAPID_PUBLIC_KEY="${keyText(ecdh.getPublicKey())}"`,
    `VAPID_PRIVATE_KEY=${keyText(raw)}`,
    '',
  ]);

  const result = await ensureVapidEnv(envPath, 'webmaster@example.com');

  assert.equal(result.repaired, true);
  assert.equal(bytesOf(result.privateKey).length, 32);
  assert.equal(result.generated, false);
});

test('a placeholder private key is not padded into a guessable key', async () => {
  const envPath = await envWith(['VAPID_PUBLIC_KEY=', 'VAPID_PRIVATE_KEY=changeme', '']);

  const result = await ensureVapidEnv(envPath, 'webmaster@example.com');

  assert.equal(result.generated, true);
  assert.notEqual(
    result.privateKey,
    keyText(Buffer.concat([Buffer.alloc(26), bytesOf('changeme')])),
  );
  assert.equal(bytesOf(result.privateKey).length, 32);
});

test('a lost private key gets a new pair, and says every device must subscribe again', async () => {
  const envPath = await envWith(['VAPID_PUBLIC_KEY=old-public', 'VAPID_PRIVATE_KEY=', '']);

  const result = await ensureVapidEnv(envPath, 'webmaster@example.com');

  assert.equal(result.generated, true);
  assert.equal(result.replacedPublicKey, true);
  assert.notEqual(result.publicKey, 'old-public');
});

test('a complete, valid .env is not rewritten', async () => {
  const { publicKey, privateKey } = generateVapidKeys();
  const content = [
    `VAPID_PUBLIC_KEY=${publicKey}`,
    `VAPID_PRIVATE_KEY=${privateKey}`,
    'VAPID_SUBJECT=mailto:push@example.com',
    '',
  ].join('\r\n');
  const envPath = await envWith([content]);
  // Read-only: any write, even of the same bytes, would throw.
  await chmod(envPath, 0o444);

  try {
    await ensureVapidEnv(envPath, 'webmaster@example.com');
  } finally {
    await chmod(envPath, 0o644);
  }

  assert.equal(await readFile(envPath, 'utf8'), content);
});

test('fills existing empty VAPID keys in .env without appending duplicates', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'myclash-vapid-'));
  const envPath = path.join(dir, '.env');
  await writeFile(
    envPath,
    [
      'DOMAIN=myclash.fr',
      'LETSENCRYPT_EMAIL=webmaster@example.com',
      'VAPID_PUBLIC_KEY=',
      'VAPID_PRIVATE_KEY=',
      'VAPID_SUBJECT=',
      '',
    ].join('\n'),
  );

  const result = await ensureVapidEnv(envPath, 'webmaster@example.com', {
    generateKeys: () => ({ publicKey: 'public-key', privateKey: 'private-key' }),
  });

  const updated = await readFile(envPath, 'utf8');
  assert.equal(result.generated, true);
  assert.match(updated, /^VAPID_PUBLIC_KEY=public-key$/m);
  assert.match(updated, /^VAPID_PRIVATE_KEY=private-key$/m);
  assert.match(updated, /^VAPID_SUBJECT=mailto:webmaster@example.com$/m);
  assert.equal(updated.match(/^VAPID_PUBLIC_KEY=/gm)?.length, 1);
  assert.equal(updated.match(/^VAPID_PRIVATE_KEY=/gm)?.length, 1);
});

test('preserves a complete existing VAPID key pair', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'myclash-vapid-'));
  const envPath = path.join(dir, '.env');
  await writeFile(
    envPath,
    [
      'VAPID_PUBLIC_KEY=existing-public',
      'VAPID_PRIVATE_KEY=existing-private',
      'VAPID_SUBJECT=mailto:push@example.com',
      '',
    ].join('\n'),
  );

  const result = await ensureVapidEnv(envPath, 'webmaster@example.com', {
    generateKeys: () => {
      throw new Error('should not generate');
    },
  });

  const updated = await readFile(envPath, 'utf8');
  assert.equal(result.generated, false);
  assert.match(updated, /^VAPID_PUBLIC_KEY=existing-public$/m);
  assert.match(updated, /^VAPID_PRIVATE_KEY=existing-private$/m);
  assert.match(updated, /^VAPID_SUBJECT=mailto:push@example.com$/m);
});
