/**
 * lice-actions.ts — an Event's pistes and venues, Claude's draft actions only (slice S4; rulings
 * 1049, 1050, 1057; design §4b). Marie tells Claude "add four pistes", "rename Piste 4 to Finals
 * piste", "delete Piste 3" or "use our venue Gymnase Jean Moulin". Each draft holds one action
 * (`ONE_EVENT_ACTION`), of one kind and its own draft type, so a draft never supersedes another
 * kind's: `create_lices` (`lices_add`), `rename_lice` (`lice_rename`), `delete_lice`
 * (`lice_delete`, `lice-delete-action.ts`), `link_venue` (`venue_link`, `venue-link-action.ts`).
 *
 * Every check of the first two kinds lives here, each an entry of the frame of Claude's row kinds
 * (`row-actions.ts`), which asks them at the save, before Apply's claim and at its write. The MCP
 * tools build their actions and ask their refusals here too.
 */
import type { ReadableDraftAction } from '@myclash/types';
import { containsUuidShape } from '../../common/uuid-shape';
import { liceColorSchema, liceNameSchema } from '../lices/dto/lices.dto';
import { liceNameKey, readEventPistes, type EventPiste } from '../lices/lice-by-name';
import { plainText } from '../../common/plain-text';
import type { RowKind, RowMisfit } from './row-actions';

type Action = Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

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
const nameTaken = (names: readonly string[]): RowMisfit => ({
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
export const CREATE_LICES: RowKind = {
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
export function renameMisfit(pistes: readonly EventPiste[], action: Action): RowMisfit | null {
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
export const RENAME_LICE: RowKind = {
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
