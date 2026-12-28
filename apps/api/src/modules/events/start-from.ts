import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { assertTeamRulesFit } from '../teams/composition/rules-fit';
import { resolveCatalogWeapon } from '../fighters/weapon-catalog.util';
import type { CreateTournamentDto } from './dto/events.dto';
import { assertKindSwitchPlayable } from './duels-rule';
import { assertFitsKind, kindColumnsOfSave, kindInForce, storedKind } from './tournament-kind';

/**
 * "Start from another Tournament" (ruling 1886): a new Tournament with the settings of one the club
 * already has, and none of its people, Pools or bouts. The copy is made once; a later change of the
 * source does not reach it.
 *
 * Every column of `tournaments` is in ONE of the two lists: `start-from.columns.test.ts` reads the
 * migrations and fails for a column in neither, so a new setting cannot be forgotten in silence.
 */
export const COPIED_COLUMNS = [
  'entrant_kind',
  'team_default_size',
  'blind_line_up',
  'team_rules',
  'seat_weapons',
  'armoury',
  'max_participants',
  'max_waitlist',
  'format_json',
  'ruleset_code',
  'ruleset_version',
  'ruleset_config',
  'scoring_config_json',
  'lock_config_json',
  'penalty_ruleset_id',
  'penalty_ruleset_version',
  'forfeit_rules',
] as const;

export const NEVER_COPIED_COLUMNS = [
  'id',
  'event_id',
  'slug',
  'name',
  'weapon',
  'color',
  'logo_url',
  'status',
  'sort_order',
  'wizard_step',
  // Worked out for each Tournament once it exists.
  'ruleset_content_hash',
  'results_withheld',
  'created_at',
  'updated_at',
] as const;

/** What a create may not send beside `startFrom`: it comes from the source. */
const FROM_THE_SOURCE = [
  'rulesetCode',
  'rulesetVersion',
  'rulesetConfig',
  'lockConfig',
  'scoringConfig',
  'penaltyRulesetId',
  'forfeitRules',
  'format',
] as const;

type Row = Record<string, unknown>;

/** The source, when the club of the new Tournament owns it. Another club's reads as not there. */
async function readSource(db: SupabaseClient, sourceId: string, orgId: string): Promise<Row> {
  const { data, error } = await db
    .from('tournaments')
    .select('*, events!inner(organization_id)')
    .eq('id', sourceId)
    .eq('events.organization_id', orgId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  if (!data) {
    throw new NotFoundException({
      code: 'start_from_not_found',
      message: 'The Tournament to start from was not found in this club.',
    });
  }
  return data as Row;
}

/**
 * The columns the copy stores: the source's, then what the first step sends over them, through the
 * checks a save of the source would pass. The ruleset keeps its version, which the source pinned: a
 * newer one is offered on the settings page, as for the source itself.
 */
export function columnsFromSource(
  source: Row,
  dto: CreateTournamentDto,
  weapon: string | null,
): Row {
  const copied: Row = Object.fromEntries(COPIED_COLUMNS.map((column) => [column, source[column]]));
  // A sabre has no longsword's stock.
  if (weapon !== source['weapon']) copied['armoury'] = null;
  const kind = kindInForce(storedKind(source['entrant_kind']), dto);
  assertFitsKind(kind, dto);
  assertTeamRulesFit(kind, { ...copied, weapon }, dto);
  assertKindSwitchPlayable(source['entrant_kind'], dto, copied['ruleset_config']);
  if (dto.maxParticipants !== undefined) copied['max_participants'] = dto.maxParticipants;
  if (dto.maxWaitlist !== undefined) copied['max_waitlist'] = dto.maxWaitlist;
  return { ...copied, ...kindColumnsOfSave(source['entrant_kind'], dto, source['format_json']) };
}

interface SlotRow {
  phase_type: string;
  slot_index: number;
  display_name: string | null;
  tournament_slot_allowed_skills: Array<{ skill_id: string }>;
}

/** The referee places of each phase. None stored: the Event's own default applies, as for the source. */
async function readStaffing(db: SupabaseClient, tournamentId: string): Promise<SlotRow[]> {
  const { data, error } = await db
    .from('tournament_slot_config')
    .select('phase_type, slot_index, display_name, tournament_slot_allowed_skills(skill_id)')
    .eq('tournament_id', tournamentId);
  if (error) throw databaseFailed('the read of tournament_slot_config', error);
  return (data ?? []) as SlotRow[];
}

async function writeStaffing(db: SupabaseClient, tournamentId: string, slots: SlotRow[]) {
  if (slots.length === 0) return;
  const rows = slots.map(({ phase_type, slot_index, display_name }) => ({
    ...{ tournament_id: tournamentId, phase_type, slot_index, display_name },
  }));
  const { data, error } = await db
    .from('tournament_slot_config')
    .insert(rows)
    .select('id, phase_type, slot_index');
  if (error) throw databaseFailed('the write of tournament_slot_config', error);
  const skills = slots.flatMap((slot) => {
    const made = data.find(
      (row) => row.phase_type === slot.phase_type && row.slot_index === slot.slot_index,
    );
    return slot.tournament_slot_allowed_skills.map(({ skill_id }) => ({
      ...{ slot_config_id: made?.id, skill_id },
    }));
  });
  if (skills.length === 0) return;
  const written = await db.from('tournament_slot_allowed_skills').insert(skills);
  if (written.error)
    throw databaseFailed('the write of tournament_slot_allowed_skills', written.error);
}

/**
 * Makes the Tournament. The staffing is read before the row is written, and a staffing that cannot be
 * written takes the row back: a draft left behind without it would look whole, and hold the link name.
 */
export async function insertFromAnother(
  db: SupabaseClient,
  event: { id: string; organization_id: string },
  dto: CreateTournamentDto & { startFrom: string },
): Promise<Row & { id: string }> {
  const beside = FROM_THE_SOURCE.filter((field) => dto[field] !== undefined);
  if (beside.length > 0) {
    throw new BadRequestException(`Not beside startFrom, which copies it: ${beside.join(', ')}`);
  }
  const source = await readSource(db, dto.startFrom, event.organization_id);
  const weapon = dto.weapon?.trim() ? await resolveCatalogWeapon(db, dto.weapon) : null;
  const columns = columnsFromSource(source, dto, weapon);
  const staffing = await readStaffing(db, dto.startFrom);
  const { data, error } = await db
    .from('tournaments')
    .insert({
      ...columns,
      event_id: event.id,
      slug: dto.slug,
      name: dto.name.trim(),
      weapon,
      color: dto.color ?? null,
      status: 'draft',
      wizard_step: dto.wizardStep ?? null,
    })
    .select('*')
    .single();
  if (error) throw databaseFailed('the write of tournaments', error);
  try {
    await writeStaffing(db, data.id, staffing);
  } catch (failure) {
    const back = await db.from('tournaments').delete().eq('id', data.id);
    if (back.error)
      reportDatabaseFault('the write of tournaments', back.error, 'events/tournaments');
    throw failure;
  }
  return data;
}

/** A Tournament the club may start from, with the Event that holds it. */
export interface TournamentSource {
  id: string;
  name: string;
  eventId: string;
  eventName: string;
}

/** Every Tournament of the club: those of `eventId` first, then those of its other Events, newest first. */
export async function listTournamentSources(
  db: SupabaseClient,
  eventId: string,
  orgId: string,
): Promise<TournamentSource[]> {
  const { data, error } = await db
    .from('events')
    .select('id, name, start_date')
    .eq('organization_id', orgId)
    .order('start_date', { ascending: false });
  if (error) throw databaseFailed('the read of events', error);
  const events = [...(data ?? [])].sort(
    (a, b) => Number(b.id === eventId) - Number(a.id === eventId),
  );
  const rows = await readEveryRowOfListOrFault<{ id: string; name: string; event_id: string }>(
    'the read of tournaments',
    events.map((event) => event.id),
    (piece) => db.from('tournaments').select('id, name, event_id').in('event_id', piece),
  );
  return events.flatMap((event) =>
    rows
      .filter((row) => row.event_id === event.id)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ id, name }) => ({ id, name, eventId: event.id, eventName: event.name })),
  );
}
