import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { EVENT_KINDS } from '@myclash/types';
import { z } from 'zod';
import type { McpCaller } from '../mcp-server';

/** A preview's confirmation stays good for ten minutes. */
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Who may open it (`sub` the person, `cid` the app) and until when, on every kind. */
const sealed = {
  v: z.literal(1),
  sub: z.string(),
  cid: z.string(),
  /** Epoch ms. */
  exp: z.number(),
};

/** A referee swap, as `preview_referee_assignment` showed it. */
const refereeSchema = z
  .object({
    ...sealed,
    kind: z.literal('referee'),
    matchId: z.string(),
    role: z.string(),
    /** null = remove the holder. */
    personId: z.string().nullable(),
    /** Who held the role at preview time. */
    prev: z.string().nullable(),
    /**
     * Who holds the role once written, as the preview said (`to`): the new person for a swap,
     * the Pool's or Lice's holder (or nobody) for a removal.
     */
    next: z.string().nullable(),
    /** The Discouraged reason codes the preview showed, sorted. */
    codes: z.array(z.string()),
  })
  .strict();

/** A saved draft, as a draft tool showed it: `updatedAt` is the draft row's as it was shown. */
const draftSchema = z
  .object({
    ...sealed,
    kind: z.literal('draft'),
    draftId: z.string(),
    eventId: z.string(),
    updatedAt: z.string(),
  })
  .strict();

/**
 * An Event to create, as `draft_event` showed it (ruling 1049): there is no Event yet to hold a
 * draft, so the token carries the create's fields, already validated, and the club's id. Every
 * field is resolved (the default time zone and kind included): the create gets what was shown.
 */
const eventSchema = z
  .object({
    ...sealed,
    kind: z.literal('event'),
    orgId: z.string(),
    name: z.string(),
    slug: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    city: z.string().nullable(),
    country: z.string().nullable(),
    timezone: z.string(),
    eventKind: z.enum(EVENT_KINDS),
  })
  .strict();

const payloadSchema = z.discriminatedUnion('kind', [refereeSchema, draftSchema, eventSchema]);

type ConfirmationPayload = z.infer<typeof payloadSchema>;
type ConfirmationKind = ConfirmationPayload['kind'];
export type RefereeConfirmation = z.infer<typeof refereeSchema>;
export type DraftConfirmation = z.infer<typeof draftSchema>;
export type EventConfirmation = z.infer<typeof eventSchema>;

/** What a tool seals: one kind's fields, without `v` and `exp`. */
type SealablePayload =
  | Omit<RefereeConfirmation, 'v' | 'exp'>
  | Omit<DraftConfirmation, 'v' | 'exp'>
  | Omit<EventConfirmation, 'v' | 'exp'>;

/** The 32-byte key for sealing, derived once from the server secret. */
export function confirmationKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'myclash/mcp/confirm/v1', 32));
}

/** Seals a payload (the caller supplies all but `v` and `exp`) into one opaque token. */
export function sealConfirmation(
  key: Buffer,
  payload: SealablePayload,
  now: number,
): { token: string; expiresAt: string } {
  const exp = now + CONFIRMATION_TTL_MS;
  const body = Buffer.from(JSON.stringify({ ...payload, v: 1, exp }), 'utf8');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  const ciphertext = Buffer.concat([cipher.update(body), cipher.final()]);
  const token = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
  return { token, expiresAt: new Date(exp).toISOString() };
}

/**
 * The payload, or null for anything wrong with the token. Never throws on input. A token of
 * another kind than `kind` (one, or a list) is null too: a referee swap's confirmation never
 * applies a draft, and back.
 */
export function openConfirmation<K extends ConfirmationKind>(
  key: Buffer,
  token: unknown,
  caller: McpCaller,
  now: number,
  kind: K | readonly K[],
): Extract<ConfirmationPayload, { kind: K }> | null {
  if (typeof token !== 'string') return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length <= IV_BYTES + TAG_BYTES) return null;
  let plain: string;
  try {
    // The tag length pinned: unpinned, `setAuthTag` takes a shorter tag. The slice below always
    // gives 16 bytes, so this is defence in depth.
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    plain = Buffer.concat([
      decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(plain);
  } catch {
    return null;
  }
  const parsed = payloadSchema.safeParse(json);
  if (!parsed.success) return null;
  const p = parsed.data;
  if (now >= p.exp) return null;
  if (p.sub !== caller.userId || p.cid !== caller.clientId) return null;
  const kinds: readonly ConfirmationKind[] = typeof kind === 'string' ? [kind] : kind;
  if (!kinds.includes(p.kind)) return null;
  return p as Extract<ConfirmationPayload, { kind: K }>;
}
