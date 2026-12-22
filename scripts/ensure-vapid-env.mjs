// The Web Push (VAPID) key pair in .env. Called by ensure-prod-env.mjs, which the deploy runs and
// whose result carries this step's outcome to the deploy's log.
import { createECDH } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

function base64url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

/**
 * A P-256 private key is 32 bytes, and the push library refuses any other length on every send.
 * Node's getPrivateKey() drops leading zero bytes, so about 1 key in 200 came out short (old-code
 * review finding G3). Left-padding with zeros gives the same number: the same key.
 */
const PRIVATE_KEY_BYTES = 32;

function padded(raw) {
  if (raw.length >= PRIVATE_KEY_BYTES) return raw;
  return Buffer.concat([Buffer.alloc(PRIVATE_KEY_BYTES - raw.length), raw]);
}

export function generateVapidKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    publicKey: base64url(ecdh.getPublicKey()),
    privateKey: base64url(padded(ecdh.getPrivateKey())),
  };
}

/**
 * A stored key shorter than this is not a dropped-zero key but a placeholder (`changeme` decodes to
 * 6 bytes): padding it would make a key anyone can guess. 31 bytes is 1 key in 256, 30 is 1 in
 * 65,536.
 */
const MIN_STORED_PRIVATE_KEY_BYTES = 30;

/** The bytes of a stored key. Node's base64url decoder skips quotes and `=` padding. */
function keyBytes(text) {
  return Buffer.from(text, 'base64url');
}

/** The public key of a private key's bytes, or null when they are not a P-256 private key. */
function publicKeyOf(raw) {
  if (raw.length < MIN_STORED_PRIVATE_KEY_BYTES || raw.length > PRIVATE_KEY_BYTES) return null;
  try {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(padded(raw));
    return ecdh.getPublicKey();
  } catch {
    return null;
  }
}

/**
 * The pair to keep, from the stored text of each key. A short private key is padded, and a
 * missing public key is derived, only when the private key provably belongs to the pair: devices
 * subscribed with the public key keep receiving. A pair this cannot read is kept as it is. A
 * private key that is not a key, alone, counts as none.
 */
function repairedPair(publicText, privateText) {
  const kept = { publicKey: publicText, privateKey: privateText, repaired: false };
  if (!privateText) return kept;
  const raw = keyBytes(privateText);
  const derived = publicKeyOf(raw);
  if (!derived) return publicText ? kept : { ...kept, privateKey: '' };
  if (publicText && !derived.equals(keyBytes(publicText))) return kept;
  if (publicText && raw.length === PRIVATE_KEY_BYTES) return kept;
  return {
    publicKey: publicText || base64url(derived),
    privateKey: base64url(padded(raw)),
    repaired: true,
  };
}

function parseEnv(content) {
  const values = new Map();
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (match?.[1]) values.set(match[1], match[2] ?? '');
  }
  return values;
}

function setEnvValue(content, key, value) {
  const lines = content.split(/\r?\n/);
  let found = false;
  const updated = lines.map((line) => {
    if (line.match(new RegExp(`^\\s*${key}=`))) {
      found = true;
      return `${key}=${value}`;
    }
    return line;
  });

  if (!found) {
    if (updated.length > 0 && updated.at(-1) !== '') updated.push('');
    updated.push(`${key}=${value}`);
  }

  return updated.join('\n');
}

export async function ensureVapidEnv(envPath, email, options = {}) {
  const generateKeys = options.generateKeys ?? generateVapidKeys;
  const original = await readFile(envPath, 'utf8');
  const values = parseEnv(original);
  const subject = values.get('VAPID_SUBJECT')?.trim() || `mailto:${email}`;
  let { publicKey, privateKey, repaired } = repairedPair(
    values.get('VAPID_PUBLIC_KEY')?.trim() ?? '',
    values.get('VAPID_PRIVATE_KEY')?.trim() ?? '',
  );

  let generated = false;
  // A public key with no private key cannot be kept: every device must allow notifications again.
  let replacedPublicKey = false;
  if (!publicKey || !privateKey) {
    replacedPublicKey = Boolean(publicKey);
    ({ publicKey, privateKey } = generateKeys());
    generated = true;
    repaired = false;
  }

  // Written only when a value changed. (On a deploy, ensure-prod-env has written the file just
  // before calling this, so this alone does not stop that rewrite.)
  let content = original;
  const wanted = {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: subject,
  };
  for (const [key, value] of Object.entries(wanted)) {
    if (values.get(key) !== value) content = setEnvValue(content, key, value);
  }
  if (content !== original) {
    await writeFile(envPath, content.endsWith('\n') ? content : `${content}\n`);
  }
  return { generated, replacedPublicKey, repaired, publicKey, privateKey, subject };
}
