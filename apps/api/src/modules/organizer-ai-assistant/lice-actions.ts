/**
 * lice-actions.ts — an Event's pistes and venues, Claude's draft actions only (slice S4; rulings
 * 1049, 1050, 1057; design §4b). Marie tells Claude "add four pistes", "rename Piste 4 to Finals
 * piste", "delete Piste 3" or "use our venue Gymnase Jean Moulin". Each draft holds one action
 * (`ONE_EVENT_ACTION`), of one kind and its own draft type, so a draft never supersedes another
 * kind's: `create_lices` (`lices_add`), `rename_lice` (`lice_rename`), `delete_lice`
 * (`lice_delete`), `link_venue` (`venue_link`).
 *
 * Every check of these kinds lives here, one entry per kind in `LICE_KINDS`. The draft engine asks
 * `faults` at the save and at an edit of the draft's actions (the PATCH); it asks `misfit` before
 * Apply's claim and again after it, just before Apply's write. The MCP tools build their actions
 * and ask their refusals here too. A kind with no entry is no piste action yet: the draft check
 * refuses it as unsupported.
 *
 * Before the claim, an action that no longer fits the Event refuses and the draft stays open: 409
 * `event_changed` when the Event is not as shown, else the kind's own 409 code, which the page
 * words. After the claim, at the write, any misfit is `event_changed` in Apply's words: the draft
 * is closed failed, and nothing was written, because its one action is the one refused. An
 * owner's 404 at the write is the same refusal (`applyLiceAction`).
 */
import type { ReadableDraftAction } from '@myclash/types';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { containsUuidShape } from '../../common/uuid-shape';
import { liceColorSchema, liceNameSchema } from '../lices/dto/lices.dto';
import { liceNameKey, readEventPistes, type EventPiste } from '../lices/lice-by-name';
import type { LicesService } from '../lices/lices.service';
import type { VenuesService } from '../venues/venues.service';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY, eventChanged } from './event-actions';
import { DELETE_LICE } from './lice-delete-action';
import { plainText } from '../../common/plain-text';
import { LINK_VENUE } from './venue-link-action';

type Action = Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type LiceActionKind = 'create_lices' | 'rename_lice' | 'delete_lice' | 'link_venue';

/** The owners a piste action is applied through; each asks its own role bar. */
export interface LiceOwners {
  lices: LicesService;
  venues: VenuesService;
}

/**
 * Why Apply would refuse an action on the Event as it is now: it is not as shown (`changed`), or a
 * refusal with its own code and words, which name no id.
 */
export type LiceMisfit = { changed: true } | { conflict: { code: string; message: string } };

/** One kind of piste action: its checks and its write. A kind may live in a file of its own. */
export interface LiceKind {
  /** What the draft check refuses in the action, without a read: its shape and rules. */
  faults(action: Action): string[];
  /** Why Apply would refuse the checked action on the Event as it is now; null: it may run. */
  misfit(db: SupabaseClient, eventId: string, action: Action): Promise<LiceMisfit | null>;
  /** Apply's write of the checked action, through its owner. */
  apply(owners: LiceOwners, eventId: string, actorUserId: string, action: Action): Promise<unknown>;
}

/** A name the Event's pistes already have: a code the page words, and the names, quoted. */
export const LICE_NAME_TAKEN = 'lice_name_taken';

/**
 * The one sentence of a name `who` (the Event, or its name) already has, the tools' and Apply's:
 * each name through `plainText`, so one that holds an id is never shown.
 */
export function pisteNameTaken(who: string, names: readonly string[]): string {
  const shown = names.flatMap((name) => plainText(name) ?? []);
  if (shown.length === 0) return `${who} already has a piste of that name`;
  return `${who} already has a piste named ${shown.map((name) => `"${name}"`).join(', ')}`;
}

/** Names the Event's pistes have taken since the draft was shown: its own code and words. */
const nameTaken = (names: readonly string[]): LiceMisfit => ({
  conflict: {
    code: LICE_NAME_TAKEN,
    message: `${pisteNameTaken('The Event', names)}. Ask for a new draft with another name.`,
  },
});

/** Why a piste name cannot be used, or null: the DTO's own rule after the trim, and no id. */
function liceNameFault(name: unknown): string | null {
  if (typeof name !== 'string') return 'A piste needs a name';
  // First, and with no echo: the words go to Claude and to the draft's page.
  if (containsUuidShape(name)) return 'A piste name cannot be an id';
  const parsed = liceNameSchema.safeParse(name.trim());
  return parsed.success ? null : `Piste name "${name.trim()}": ${parsed.error.issues[0]?.message}`;
}

// ── create_lices: new pistes, after the Event's last one (ruling 1057 choices 2 and 6) ──────────

/** At most this many pistes in one draft. */
export const MAX_PISTES_PER_DRAFT = 50;

/** A piste a `create_lices` action adds: its name, trimmed, and its colour or none. */
interface NewPiste {
  name: string;
  colorHex: string | null;
}

/** The `create_lices` action that adds `pistes` in this order, each name trimmed. */
export function createLicesAction(
  pistes: ReadonlyArray<{ name: string; color?: string | null }>,
): Action {
  const lices: NewPiste[] = pistes.map((piste) => ({
    name: piste.name.trim(),
    colorHex: piste.color ?? null,
  }));
  return { kind: 'create_lices', lices };
}

/** The pistes a checked `create_lices` action adds. */
const newPistes = (action: Action): NewPiste[] =>
  (action['lices'] as Action[]).map((lice) => ({
    name: String(lice['name']).trim(),
    colorHex: (lice['colorHex'] as string | null | undefined) ?? null,
  }));

/** One piste's faults, or the key of its name when it has none. */
function newPisteFaults(lice: unknown): { faults: string[] } | { key: string } {
  if (!isRecord(lice)) return { faults: ['A piste needs a name'] };
  const nameFault = liceNameFault(lice['name']);
  if (nameFault) return { faults: [nameFault] };
  const name = String(lice['name']).trim();
  const color = lice['colorHex'] ?? null;
  if (color !== null && !liceColorSchema.safeParse(color).success) {
    return { faults: [`The colour of piste "${name}" must be #rrggbb`] };
  }
  return { key: liceNameKey(name) };
}

/** 1 to 50 pistes, each name and colour by the DTO's own rules, no name given twice. */
function createLicesFaults(action: Action): string[] {
  const lices = action['lices'];
  if (!Array.isArray(lices) || lices.length === 0) return ['A piste draft adds at least one piste'];
  if (lices.length > MAX_PISTES_PER_DRAFT) {
    return [`At most ${MAX_PISTES_PER_DRAFT} pistes in one draft`];
  }
  const faults: string[] = [];
  const keys = new Set<string>();
  for (const lice of lices) {
    const checked = newPisteFaults(lice);
    if ('faults' in checked) faults.push(...checked.faults);
    else if (keys.has(checked.key)) {
      faults.push(`The name "${String((lice as Action)['name']).trim()}" is given twice`);
    } else keys.add(checked.key);
  }
  return faults;
}

/** The names of a checked `create_lices` action that the Event's pistes already have. */
export function takenPisteNames(pistes: readonly EventPiste[], action: Action): string[] {
  const keys = new Set(pistes.map((piste) => liceNameKey(piste.name)));
  return newPistes(action)
    .map((piste) => piste.name)
    .filter((name) => keys.has(liceNameKey(name)));
}

/**
 * The race: two Applies at once (the draft page and Claude's, or two admins) can both pass the
 * name check, then both write the same name. The database holds no unique piste name, so Claude's
 * one-name rule is best-effort.
 */
const CREATE_LICES: LiceKind = {
  faults: createLicesFaults,
  async misfit(db, eventId, action) {
    const taken = takenPisteNames(await readEventPistes(db, eventId), action);
    return taken.length === 0 ? null : nameTaken(taken);
  },
  apply: (owners, eventId, actorUserId, action) =>
    owners.lices.createMany(eventId, newPistes(action), actorUserId),
};

/** A `create_lices` action by name: each piste the draft stored, its name and its colour. */
export function readableCreateLices(action: Action): ReadableDraftAction {
  const lices = Array.isArray(action['lices']) ? action['lices'].filter(isRecord) : [];
  return {
    kind: 'create_lices',
    pistes: lices.map((lice) => ({
      name: plainText(lice['name']),
      color: liceColorSchema.safeParse(lice['colorHex']).success
        ? (lice['colorHex'] as string)
        : null,
    })),
  };
}

// ── rename_lice: one piste's new name (ruling 1057 choice 2) ────────────────────────────────────

/**
 * The `rename_lice` action that names `piste` `name`, trimmed. It stores the name the piste has
 * now (`before`): Apply refuses when the piste no longer has it, and the words read it after the
 * piste is renamed again or deleted (design §4b).
 */
export function renameLiceAction(piste: EventPiste, name: string): Action {
  return { kind: 'rename_lice', liceId: piste.id, before: piste.name, name: name.trim() };
}

/** The piste it names (its id is checked by `checkIds`), the name it had, and a new name. */
function renameLiceFaults(action: Action): string[] {
  const faults: string[] = [];
  if (typeof action['liceId'] !== 'string') faults.push('A piste rename names its piste');
  const { before, name } = action;
  if (typeof before !== 'string' || before === '') {
    faults.push('A piste rename must hold the name the piste had when it was made');
  }
  const nameFault = liceNameFault(name);
  if (nameFault) faults.push(nameFault);
  else if (String(name).trim() === before) faults.push('The piste already has this name');
  return faults;
}

/**
 * Why a checked rename does not fit the Event's pistes as they are now: the piste is gone, is
 * another Event's or was renamed since (not as shown), or another piste has the new name (case,
 * accents and spaces ignored). Null: it may run.
 */
export function renameMisfit(pistes: readonly EventPiste[], action: Action): LiceMisfit | null {
  const piste = pistes.find((one) => one.id === action['liceId']);
  if (!piste || piste.name !== action['before']) return { changed: true };
  const name = String(action['name']).trim();
  const key = liceNameKey(name);
  const taken = pistes.some((other) => other.id !== piste.id && liceNameKey(other.name) === key);
  return taken ? nameTaken([name]) : null;
}

/**
 * The races: a rename of the piste between Apply's last check and this write is the last writer's,
 * as two organisers saving the piste at once. Two Applies at once (the draft page and Claude's, or
 * two admins) can both pass the name check, then both write the same name. The database holds no
 * unique piste name, so Claude's one-name rule is best-effort.
 */
const RENAME_LICE: LiceKind = {
  faults: renameLiceFaults,
  misfit: async (db, eventId, action) => renameMisfit(await readEventPistes(db, eventId), action),
  apply: (owners, _eventId, actorUserId, action) =>
    owners.lices.update(String(action['liceId']), { name: String(action['name']) }, actorUserId),
};

/**
 * A `rename_lice` action by name: the name the piste had and its new one, as the draft stored
 * them, so a piste renamed again or deleted since still reads.
 */
export function readableRenameLice(action: Action): ReadableDraftAction {
  return {
    kind: 'rename_lice',
    before: plainText(action['before']),
    after: plainText(typeof action['name'] === 'string' ? action['name'].trim() : undefined),
  };
}

const LICE_KINDS: Partial<Record<LiceActionKind, LiceKind>> = {
  create_lices: CREATE_LICES,
  rename_lice: RENAME_LICE,
  delete_lice: DELETE_LICE,
  link_venue: LINK_VENUE,
};

/** An own key only: a stored kind of `constructor` would find Object.prototype's. */
export const isLiceActionKind = (kind: unknown): kind is LiceActionKind =>
  Object.hasOwn(LICE_KINDS, String(kind));

/** The entry of a piste action the caller has asked `isLiceActionKind` of. */
const kindOf = (action: Action): LiceKind => LICE_KINDS[action['kind'] as LiceActionKind]!;

/** What the draft check refuses in a piste action, without a read. */
export function liceActionFaults(action: Action): string[] {
  return kindOf(action).faults(action);
}

/**
 * A misfit as Apply's refusal. Before the claim: `event_changed` when not as shown, else the kind's
 * own conflict; the draft stays open. After it (`claimed`): one refusal for either.
 */
function refusalOf(misfit: LiceMisfit, claimed: boolean): ConflictException {
  if (claimed) return eventChanged(EVENT_CHANGED_IN_APPLY);
  if ('changed' in misfit) return eventChanged(EVENT_CHANGED);
  return new ConflictException(misfit.conflict);
}

async function assertLiceActionFits(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  claimed: boolean,
): Promise<void> {
  const misfit = await kindOf(action).misfit(db, eventId, action);
  if (misfit) throw refusalOf(misfit, claimed);
}

/**
 * Before Apply's claim: a draft's piste actions against the Event as it is now, so a stale draft
 * is refused and stays open. No read when the draft holds none.
 */
export async function assertLiceDraftFits(
  db: SupabaseClient,
  eventId: string,
  actions: readonly Action[],
): Promise<void> {
  for (const action of actions) {
    if (isLiceActionKind(action['kind'])) await assertLiceActionFits(db, eventId, action, false);
  }
}

/**
 * Apply's write of one piste action, after its claim, once it is checked against the Event again.
 * The race: the Event, the piste or the venue deleted between that check and the owner's bar is
 * the owner's 404, which names it by its id ("Lice <id> not found"). It is "the Event changed" in
 * Apply's words instead, for every kind, and nothing was written: the owner refuses before it
 * writes.
 */
export async function applyLiceAction(
  db: SupabaseClient,
  owners: LiceOwners,
  eventId: string,
  actorUserId: string,
  action: Action,
): Promise<unknown> {
  await assertLiceActionFits(db, eventId, action, true);
  try {
    return await kindOf(action).apply(owners, eventId, actorUserId, action);
  } catch (error) {
    if (error instanceof NotFoundException) throw eventChanged(EVENT_CHANGED_IN_APPLY);
    throw error;
  }
}
