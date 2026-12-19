/**
 * tournament-settings-action.ts — `update_tournament`, Claude's draft of a Tournament's settings
 * (slice S5; rulings 1049, 1050, 1059.4, 1059.5; review M1, M2, M3). Marie tells Claude "make the
 * Pools 7, raise the cap to 64". The draft stores the Tournament's name, each changed setting
 * (`changes`, by the save's names) and its value when drafted (`before`, S3's as-shown model), and
 * the words of what follows: what a change of kind clears (`clears`), the match rules back to the
 * new ruleset's (`rulesReset`), a format change that may end the Tournament (`mayEnd`). Its entry
 * is plugged into the row kinds' frame (`row-actions.ts`).
 *
 * The settings Claude may change (ruling 1059.4): name, weapon, ruleset and version, format, cap,
 * waiting list, colour, kind and team size. Never the status (its own kind), the logo, the scoring
 * and lock settings, the penalties, the forfeit rules, the team rules, the seat weapons or the
 * Armoury.
 *
 * Before Apply's claim: the Tournament gone, another Event's, renamed, or a setting changed since
 * it was drafted is "not as shown"; then what MyClash refuses now (`settingsMisfit`). Apply writes
 * through `updateTournament`, with only the changes: ONE update, so a trigger's refusal at the
 * write (a Registration landed in between) wrote nothing, and passes in its own words.
 */
import { stableStringify } from '@myclash/rulesets';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { updateTournamentSchema, type UpdateTournamentDto } from '../events/dto/events.dto';
import { normalizeRulesetVersion } from '../events/ruleset-row-projection';
import type { RowKind, RowMisfit, RowOwners } from './row-actions';
import { settingsMisfit, type SettingsRow } from './tournament-settings-checks';

type Action = Record<string, unknown>;

/** The settings Claude may change, by the save's names (ruling 1059.4). */
export const SETTINGS_FIELDS = [
  'name',
  'weapon',
  'rulesetCode',
  'rulesetVersion',
  'format',
  'maxParticipants',
  'maxWaitlist',
  'color',
  'entrantKind',
  'teamDefaultSize',
] as const;
export type SettingsField = (typeof SETTINGS_FIELDS)[number];

/** The save's own schema, for these settings only: a change of any other is refused. */
const settingsSchema = updateTournamentSchema
  .pick({
    name: true,
    weapon: true,
    rulesetCode: true,
    rulesetVersion: true,
    format: true,
    maxParticipants: true,
    maxWaitlist: true,
    color: true,
    entrantKind: true,
    teamDefaultSize: true,
  })
  .strict();

/** What a change of kind clears, by its words (`TournamentClear`). */
export const CLEARS = [
  'waitlist',
  'format',
  'teamSize',
  'lineUp',
  'teamRules',
  'seatWeapons',
  'armoury',
] as const;

/** The row a settings draft reads: each setting, and what a change of kind clears. */
export const TOURNAMENT_SETTINGS_SELECT =
  'id, name, status, weapon, ruleset_code, ruleset_version, format_json, max_participants, ' +
  'max_waitlist, color, entrant_kind, team_default_size, blind_line_up, team_rules, ' +
  'seat_weapons, armoury';

/** The Event's Tournament `tournamentId` as it is now; null when the Event has none of that id. */
export async function readTournamentSettings(
  db: SupabaseClient,
  eventId: string,
  tournamentId: string,
): Promise<SettingsRow | null> {
  const { data, error } = await db
    .from('tournaments')
    .select(TOURNAMENT_SETTINGS_SELECT)
    .eq('id', tournamentId)
    .eq('event_id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  return data as SettingsRow | null;
}

/** Each setting as the row holds it, by the save's names; the version as the registry names it. */
export function settingsOf(row: SettingsRow): Record<SettingsField, unknown> {
  const version = row['ruleset_version'];
  return {
    name: row.name,
    weapon: row['weapon'] ?? null,
    rulesetCode: row['ruleset_code'] ?? null,
    rulesetVersion: typeof version === 'string' ? normalizeRulesetVersion(version) : null,
    format: row['format_json'] ?? null,
    maxParticipants: row['max_participants'] ?? null,
    maxWaitlist: row['max_waitlist'] ?? null,
    color: row['color'] ?? null,
    entrantKind: row['entrant_kind'],
    teamDefaultSize: row['team_default_size'] ?? null,
  };
}

/** The words of what follows a change, stored with it (the tool's reads). */
export interface SettingsWords {
  clears: Array<(typeof CLEARS)[number]>;
  rulesReset: boolean;
  mayEnd: boolean;
}

/** The `update_tournament` action of `changes` to the Tournament as it is now. */
export function tournamentSettingsAction(
  row: SettingsRow,
  changes: Partial<Record<SettingsField, unknown>>,
  words: SettingsWords,
): Action {
  const now = settingsOf(row);
  const before = Object.fromEntries(
    Object.keys(changes).map((key) => [key, now[key as SettingsField]]),
  );
  return {
    kind: 'update_tournament',
    tournamentId: row.id,
    name: row.name,
    changes,
    before,
    ...words,
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The changes as the save's schema parses them; null when it refuses them. */
export function settingsDto(changes: unknown): UpdateTournamentDto | null {
  const parsed = settingsSchema.safeParse(changes);
  return parsed.success ? (parsed.data as UpdateTournamentDto) : null;
}

/** The words of what follows: a list of known clears, two flags. */
function wordsFaults(action: Action): string[] {
  const { clears, rulesReset, mayEnd } = action;
  const known =
    Array.isArray(clears) && clears.every((c) => (CLEARS as readonly unknown[]).includes(c));
  return known && typeof rulesReset === 'boolean' && typeof mayEnd === 'boolean'
    ? []
    : ['A Tournament settings draft must say what follows its change'];
}

/** The Tournament it names (its id is checked by `checkIds`), its name, its changes, the words. */
function settingsFaults(action: Action): string[] {
  const { tournamentId, name, changes, before } = action;
  const faults: string[] = [];
  if (typeof tournamentId !== 'string') {
    faults.push('A Tournament settings draft names its Tournament');
  }
  if (typeof name !== 'string' || name === '') {
    faults.push(
      'A Tournament settings draft must hold the name the Tournament had when it was made',
    );
  }
  const keys = isObject(changes) ? Object.keys(changes) : [];
  if (keys.length === 0) faults.push('A Tournament settings draft changes at least one setting');
  else {
    const parsed = settingsSchema.safeParse(changes);
    if (!parsed.success) {
      faults.push(
        ...parsed.error.issues.map(
          (i) => `Tournament ${i.path.map(String).join('.')}: ${i.message}`,
        ),
      );
    }
  }
  const shown = isObject(before) ? Object.keys(before).sort() : null;
  if (stableStringify(shown) !== stableStringify([...keys].sort())) {
    faults.push('A Tournament settings draft must hold each setting it changes as it was then');
  }
  return [...faults, ...wordsFaults(action)];
}

/**
 * Why a checked settings draft does not fit the Tournament as it is now: gone, another Event's,
 * renamed or a changed setting moved since (not as shown); else what MyClash refuses now. Null:
 * it may run.
 */
async function settingsActionMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  owners: RowOwners,
  actorUserId: string,
): Promise<RowMisfit | null> {
  const row = await readTournamentSettings(db, eventId, String(action['tournamentId']));
  if (!row || row.name !== action['name']) return { changed: true };
  const now = settingsOf(row);
  const before = action['before'] as Record<string, unknown>;
  for (const key of Object.keys(before)) {
    if (stableStringify(now[key as SettingsField]) !== stableStringify(before[key])) {
      return { changed: true };
    }
  }
  const dto = settingsDto(action['changes'])!;
  return settingsMisfit(db, owners.events, row, dto as Record<string, unknown>, actorUserId);
}

/**
 * Apply's write, through the owner, with only the changes, in ONE update. The race: a
 * Registration or a phase landing after Apply's last check is the trigger's 409 at that update
 * (`entrant_kind_settled`, `kind_locked_by_phase`, `format_below_rounds`, a League link's
 * `league_link_blocks_team`): nothing was written, and `apply_draft` passes it in its own words.
 * A Tournament deleted in between is the owner's 404, which `applyRowAction` words as "the Event
 * changed". THE RACE, named and accepted: a Tournament that starts between Apply's last check and
 * this update makes the save refuse a ruleset move with its 403 (the audited re-pin's), which
 * `apply_draft` cannot tell from an owner that stopped part-way: Claude answers "part of it may
 * have run" though nothing was written. The draft closes failed and the Tournament is as it was.
 * The window runs from Apply's last read of the clock to the save's own.
 */
export const UPDATE_TOURNAMENT: RowKind = {
  faults: settingsFaults,
  misfit: settingsActionMisfit,
  apply: (owners, _eventId, actorUserId, action) =>
    owners.events.updateTournament(
      String(action['tournamentId']),
      settingsDto(action['changes'])!,
      actorUserId,
    ),
};
