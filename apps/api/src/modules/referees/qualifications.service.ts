/**
 * qualifications.service.ts — T-901 / T-906 / T-903 (Task 3)
 *
 * CRUD for referee_qualifications (per-event role + rating).
 * Skills catalog: system skills + per-event custom skills.
 * Per-event availability flags + assignment counts.
 *
 * AC:
 *   - 0..3 active qualifications per user per event (one per role)
 *   - Rating 1..5 or null
 *   - Soft delete via active=false preserves history
 *   - System skills cannot be edited or deleted
 *   - Custom skills cannot be deleted if active qualifications reference them
 *   - event_referees: idempotent ensure, availability flags, enriched list
 */

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { assertPlatformTier } from '../../common/auth/platform-role';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import {
  applyAvailability,
  loadDeclaredAvailability,
  planAvailability,
  type AvailabilityDay,
  type AvailabilityPatch,
} from './referee-availability';
import { isRefereeBoardLocked, refereeBoardLocked } from './referee-lock';
import { rosterDisplayName } from './roster-display-name';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';

// ── Referee Skill types ───────────────────────────────────────────────────────

export interface RefereeSkill {
  id: string;
  eventId: string | null;
  name: string;
  color: string;
  isSystem: boolean;
  sortOrder: number;
  /** R4: free-text tooltip / subtitle. Empty string when unset. */
  description: string;
  /**
   * Per-event "hidden" flag (Slice 6 of the referees overhaul). True when
   * an `event_hidden_skills` row exists for (eventId, this skill). The
   * row-level columns on `referee_skills` stay event-agnostic — this flag
   * is composed at read time inside `listEventSkills`.
   */
  isHidden: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRefereeSkillDto {
  name: string;
  color: string;
  description?: string;
}

export interface UpdateRefereeSkillDto {
  name?: string;
  color?: string;
  /** On a system skill, a platform admin only (ruling 104). */
  description?: string;
  /** On a system skill, a platform admin only (ruling 104). */
  sortOrder?: number;
}

export type RefereeRole = 'arbitre_declarant' | 'arbitre_assesseur' | 'arbitre_table';

export const REFEREE_ROLES: RefereeRole[] = [
  'arbitre_declarant',
  'arbitre_assesseur',
  'arbitre_table',
];

export interface RefereeQualification {
  id: string;
  eventId: string;
  personId: string;
  role: RefereeRole;
  rating: number | null;
  active: boolean;
  createdAt: string;
}

// ── Task 3 types ──────────────────────────────────────────────────────────────

export interface EventRefereeRow {
  /**
   * Post-0063: personId is the canonical key. userId is a derived display
   * field — resolved from global_persons.claimed_by_user_id — nullable when
   * the person hasn't claimed an account.
   */
  personId: string;
  userId: string | null;
  /** True when the person has not claimed an account yet (= userId is null). */
  unclaimed: boolean;
  displayName: string;
  clubLabel: string | null;
  qualifications: Array<{ skillId: string; rating: number | null }>;
  /** Ticked Tournaments, as stored; empty = available for every Tournament (ruling 145). */
  tournamentIds: string[];
  /** Ticked days with their windows, as stored; empty = available every day. */
  days: AvailabilityDay[];
  assignments: Array<{ tournamentId: string; tournamentName: string; matchCount: number }>;
  totalMatchCount: number;
}

@Injectable()
export class QualificationsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
  ) {}

  // ── List qualifications for event ────────────────────────────────────────────

  async listForEvent(eventId: string, activeOnly = true): Promise<RefereeQualification[]> {
    // Post-0063: referee_qualifications.person_id is a global_persons.id, not
    // a persons.id — so a `persons ( ... )` embed has no FK to resolve and
    // PostgREST 400s. The row mapper at the bottom of this file only reads
    // qualification columns anyway, so the embed was dead code.
    let q = this.supabase.service
      .from('referee_qualifications')
      .select('*')
      .eq('event_id', eventId);

    if (activeOnly) q = q.eq('active', true) as typeof q;

    const { data, error } = await q.order('role').order('rating', { ascending: false });
    if (error) throw databaseFailed('the read of referee_qualifications', error);
    return (data ?? []).map((r) => this.map(r as Record<string, unknown>));
  }

  // ── List qualifications for a person ─────────────────────────────────────────

  async listForPerson(eventId: string, personId: string): Promise<RefereeQualification[]> {
    const { data, error } = await this.supabase.service
      .from('referee_qualifications')
      .select('*')
      .eq('event_id', eventId)
      .eq('person_id', personId)
      .eq('active', true);

    if (error) throw databaseFailed('the read of referee_qualifications', error);
    return (data ?? []).map((r) => this.map(r as Record<string, unknown>));
  }

  // ── Create or update qualification ───────────────────────────────────────────

  async upsert(
    eventId: string,
    personId: string,
    role: string,
    rating: number | null,
  ): Promise<RefereeQualification> {
    // Validate role refers to an existing skill that's usable for this event.
    const { data: skill, error: skillError } = await this.supabase.service
      .from('referee_skills')
      .select('id, is_system, event_id')
      .eq('id', role)
      .maybeSingle();

    if (skillError) throw databaseFailed('the read of referee_skills', skillError);
    if (!skill) throw new BadRequestException(`Invalid role: ${role}`);
    const skillRow = skill as { id: string; is_system: boolean; event_id: string | null };
    if (!skillRow.is_system && skillRow.event_id !== eventId) {
      throw new BadRequestException(`Skill '${role}' is not available for this event`);
    }

    if (rating !== null && (rating < 1 || rating > 5)) {
      throw new BadRequestException('Rating must be 1..5 or null');
    }

    // Post-0063: referee_qualifications is keyed exclusively on person_id.
    // Look for an existing active qualification for this role.
    const { data: existing } = await this.supabase.service
      .from('referee_qualifications')
      .select('id')
      .eq('event_id', eventId)
      .eq('role', role)
      .eq('active', true)
      .eq('person_id', personId)
      .maybeSingle();

    if (existing) {
      const { data, error } = await this.supabase.service
        .from('referee_qualifications')
        .update({ rating, updated_at: new Date().toISOString() })
        .eq('id', (existing as { id: string }).id)
        .select('*')
        .single();

      if (error) throw databaseFailed('the write of referee_qualifications', error);
      return this.map(data as Record<string, unknown>);
    }

    // Max 3 active qualifications per person per event (one per role).
    const { count } = await this.supabase.service
      .from('referee_qualifications')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('active', true)
      .eq('person_id', personId);

    if ((count ?? 0) >= 3) {
      throw new ConflictException(
        'A person can have at most 3 active qualifications (one per role)',
      );
    }

    const { data, error } = await this.supabase.service
      .from('referee_qualifications')
      .insert({ event_id: eventId, person_id: personId, role, rating, active: true })
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of referee_qualifications', error);
    return this.map(data as Record<string, unknown>);
  }

  // ── Soft delete ───────────────────────────────────────────────────────────────

  async deactivate(qualificationId: string): Promise<void> {
    const { data } = await this.supabase.service
      .from('referee_qualifications')
      .select('id')
      .eq('id', qualificationId)
      .maybeSingle();

    if (!data) throw new NotFoundException(`Qualification ${qualificationId} not found`);

    await this.supabase.service
      .from('referee_qualifications')
      .update({ active: false, updated_at: new Date().toISOString() })
      .eq('id', qualificationId);
  }

  // ── Skills catalog ────────────────────────────────────────────────────────────

  /** List system skills + the event's custom skills, sorted by isSystem desc, sortOrder asc. */
  async listEventSkills(eventId: string): Promise<RefereeSkill[]> {
    const { data, error } = await this.supabase.service
      .from('referee_skills')
      .select('*')
      .or(`is_system.eq.true,event_id.eq.${eventId}`)
      .order('is_system', { ascending: false })
      .order('sort_order', { ascending: true });

    if (error) throw databaseFailed('the read of referee_skills', error);

    // Slice 6: compose isHidden per event from event_hidden_skills. Catalog
    // callers still need every skill (so they can render the toggle); the
    // active-only projection lives in listActiveEventSkills().
    const { data: hiddenRows, error: hiddenErr } = await this.supabase.service
      .from('event_hidden_skills')
      .select('skill_id')
      .eq('event_id', eventId);
    if (hiddenErr) throw databaseFailed('the read of event_hidden_skills', hiddenErr);
    const hidden = new Set((hiddenRows ?? []).map((r) => (r as { skill_id: string }).skill_id));

    return (data ?? []).map((r) => {
      const skill = this.mapSkill(r as Record<string, unknown>);
      return { ...skill, isHidden: hidden.has(skill.id) };
    });
  }

  /** Active skills only — used by the assigner, role picker, and list column projection. */
  async listActiveEventSkills(eventId: string): Promise<RefereeSkill[]> {
    const all = await this.listEventSkills(eventId);
    return all.filter((s) => !s.isHidden);
  }

  /**
   * Hide or un-hide a skill for this event. Works for system skills too —
   * the row lives in the per-event join table, never on referee_skills,
   * so global rows stay shared.
   */
  async setSkillVisibility(
    eventId: string,
    skillId: string,
    isHidden: boolean,
    userId: string,
  ): Promise<void> {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, userId, 'admin');

    if (isHidden) {
      const { error } = await this.supabase.service
        .from('event_hidden_skills')
        .upsert({ event_id: eventId, skill_id: skillId }, { onConflict: 'event_id,skill_id' });
      if (error) throw databaseFailed('the write of event_hidden_skills', error);
    } else {
      const { error } = await this.supabase.service
        .from('event_hidden_skills')
        .delete()
        .eq('event_id', eventId)
        .eq('skill_id', skillId);
      if (error) throw databaseFailed('the write of event_hidden_skills', error);
    }
  }

  /** Create a custom skill for this event. */
  async createCustomSkill(
    eventId: string,
    dto: CreateRefereeSkillDto,
    userId: string,
  ): Promise<RefereeSkill> {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, userId, 'admin');

    const shortEventId = eventId.replace(/-/g, '').slice(0, 8);
    const nonce = randomUUID().replace(/-/g, '').slice(0, 6);
    const id = `custom-${shortEventId}-${nonce}`;

    const { data, error } = await this.supabase.service
      .from('referee_skills')
      .insert({
        id,
        event_id: eventId,
        name: dto.name,
        color: dto.color,
        is_system: false,
        sort_order: 0,
        description: dto.description ?? '',
      })
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of referee_skills', error);
    return this.mapSkill(data as Record<string, unknown>);
  }

  /**
   * Edit a skill. A system (built-in) skill keeps its name and colour; its
   * description and sort order are edited by a platform admin only (ruling
   * 104). A custom skill is edited by an admin of its Event's club.
   */
  async updateCustomSkill(
    skillId: string,
    dto: UpdateRefereeSkillDto,
    userId: string,
  ): Promise<RefereeSkill> {
    const { data: existing, error: fetchError } = await this.supabase.service
      .from('referee_skills')
      .select('*')
      .eq('id', skillId)
      .maybeSingle();

    if (fetchError) throw databaseFailed('the read of referee_skills', fetchError);
    if (!existing) throw new NotFoundException(`Skill ${skillId} not found`);

    const row = existing as Record<string, unknown>;
    const isSystem = row['is_system'] === true;

    // A built-in skill is never renamed or recoloured, even by the platform.
    if (isSystem && (dto.name !== undefined || dto.color !== undefined)) {
      throw new ForbiddenException('System skills cannot be renamed or recoloured');
    }

    await this.assertCanEditSkill(row, userId);

    const updates: {
      name?: string;
      color?: string;
      description?: string;
      sort_order?: number;
      updated_at: string;
    } = {
      updated_at: new Date().toISOString(),
    };
    if (dto.name !== undefined) updates.name = dto.name;
    if (dto.color !== undefined) updates.color = dto.color;
    if (dto.description !== undefined) updates.description = dto.description;
    if (dto.sortOrder !== undefined) updates.sort_order = dto.sortOrder;

    const { data, error } = await this.supabase.service
      .from('referee_skills')
      .update(updates)
      .eq('id', skillId)
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of referee_skills', error);
    return this.mapSkill(data as Record<string, unknown>);
  }

  /**
   * A built-in skill is shared by every club, so only a platform admin edits
   * it (operator ruling 104); a custom skill, an admin of its Event's club.
   */
  private async assertCanEditSkill(row: Record<string, unknown>, userId: string): Promise<void> {
    if (row['is_system'] === true) {
      await assertPlatformTier(
        this.supabase,
        userId,
        'platform_admin',
        'Only a platform admin edits a built-in skill',
      );
      return;
    }
    const event = await this.getEvent(row['event_id'] as string);
    await this.organizations.assertOrgRole(event.organization_id, userId, 'admin');
  }

  /**
   * Drag-reorder of an Event's catalogue: each id's `sort_order` becomes its
   * index. There is no per-Event order — this writes the skill rows
   * themselves — so it moves only this Event's own custom skills (ruling
   * 104b). A built-in skill is shared by every club and keeps the platform's
   * order; any other id refuses the whole list before anything is written.
   */
  async reorderSkills(eventId: string, orderedSkillIds: string[], userId: string): Promise<void> {
    if (orderedSkillIds.length === 0) return;
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, userId, 'admin');

    const { data: rows, error: readError } = await this.supabase.service
      .from('referee_skills')
      .select('id, event_id')
      .in('id', orderedSkillIds);
    if (readError) throw new Error(`referee skills read failed: ${readError.message}`);
    const own = new Set(
      ((rows ?? []) as { id: string; event_id: string | null }[])
        .filter((skill) => skill.event_id === eventId)
        .map((skill) => skill.id),
    );
    if (!orderedSkillIds.every((id) => own.has(id))) {
      throw new BadRequestException("Only this Event's own skills can be reordered");
    }

    // Persist each new sort_order in sequence. Single-row updates keep
    // the change small + each write is independent; in practice the
    // catalog has < 20 skills so the round-trip cost is negligible.
    for (let i = 0; i < orderedSkillIds.length; i++) {
      const id = orderedSkillIds[i]!;
      const { error } = await this.supabase.service
        .from('referee_skills')
        .update({ sort_order: i, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw databaseFailed('the write of referee_skills', error);
    }
  }

  /** Delete a custom skill. Refuses if is_system = true or active qualifications reference it. */
  async deleteCustomSkill(skillId: string, userId: string): Promise<void> {
    const { data: existing, error: fetchError } = await this.supabase.service
      .from('referee_skills')
      .select('*')
      .eq('id', skillId)
      .maybeSingle();

    if (fetchError) throw databaseFailed('the read of referee_skills', fetchError);
    if (!existing) throw new NotFoundException(`Skill ${skillId} not found`);

    const row = existing as Record<string, unknown>;
    if (row['is_system']) {
      throw new ForbiddenException('System skills cannot be deleted');
    }

    const event = await this.getEvent(row['event_id'] as string);
    await this.organizations.assertOrgRole(event.organization_id, userId, 'admin');

    // Check active qualifications referencing this skill (role = skillId, active = true)
    const { count, error: countError } = await this.supabase.service
      .from('referee_qualifications')
      .select('id', { count: 'exact', head: true })
      .eq('role', skillId)
      .eq('active', true);

    if (countError) throw databaseFailed('the read of referee_qualifications', countError);

    // R4 of the staffing overhaul (migration 0060): a skill referenced by
    // a tournament_slot_allowed_skills or event_slot_config_default_skills
    // row would otherwise be refused by its foreign key (checked at commit, 0237).
    // We count up front so the 409 message enumerates every blocker.
    const [{ count: slotTournamentCount, error: sErr1 }, { count: slotEventCount, error: sErr2 }] =
      await Promise.all([
        this.supabase.service
          .from('tournament_slot_allowed_skills')
          .select('skill_id', { count: 'exact', head: true })
          .eq('skill_id', skillId),
        this.supabase.service
          .from('event_slot_config_default_skills')
          .select('skill_id', { count: 'exact', head: true })
          .eq('skill_id', skillId),
      ]);
    if (sErr1) throw databaseFailed('the read of tournament_slot_allowed_skills', sErr1);
    if (sErr2) throw databaseFailed('the read of event_slot_config_default_skills', sErr2);

    const activeCount = count ?? 0;
    const slotCount = (slotTournamentCount ?? 0) + (slotEventCount ?? 0);
    if (activeCount > 0 || slotCount > 0) {
      const reasons: string[] = [];
      if (activeCount > 0) reasons.push(`${activeCount} active qualification(s)`);
      if (slotCount > 0) reasons.push(`${slotCount} staffing slot(s)`);
      throw new ConflictException(
        `Cannot delete skill: ${reasons.join(' and ')} still reference it`,
      );
    }

    const { error } = await this.supabase.service.from('referee_skills').delete().eq('id', skillId);

    if (error) throw databaseFailed('the write of referee_skills', error);
  }

  // ── Task 3: Event referees ────────────────────────────────────────────────────

  /**
   * Idempotently register a person as a referee for an event.
   *
   * Post-0063: event_referees keys exclusively on person_id (= global_persons.id).
   * Whether the person is claimed (auth-linked) or unclaimed makes no difference
   * here — the schema treats both identically. Claimed-vs-unclaimed only matters
   * at notification-dispatch time, where we need an email address.
   *
   * - Upserts event_referees row (ON CONFLICT DO NOTHING).
   * - Ticks global is_referee = true when the person is not already a referee.
   *   Tick-only: the flag is never auto-cleared (see removeEventReferee), so a
   *   person stays flagged as a referee even after leaving every roster.
   */
  async ensureEventReferee(eventId: string, personId: string, actorUserId: string): Promise<void> {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, actorUserId, 'admin');

    // Try the canonical case first: personId is a global_persons.id.
    const { data: globalPerson, error: gpErr } = await this.supabase.service
      .from('global_persons')
      .select('id, is_referee')
      .eq('id', personId)
      .maybeSingle();
    if (gpErr) throw databaseFailed('the read of global_persons', gpErr);

    let resolvedGlobalId: string | null = (globalPerson as { id: string } | null)?.id ?? null;
    let isRefereeRaw: boolean | string | null =
      (globalPerson as { is_referee: boolean | string | null } | null)?.is_referee ?? null;

    // Fallback: the caller may have passed an event-scoped persons.id (the
    // FE's lookup payload exposes both ids and the picker / participants-
    // page auto-add may pass either). Look the row up in `persons` and use
    // its global_person_id when set. If the row exists but the link is
    // null, surface a clearer error so the operator knows what to fix.
    if (!resolvedGlobalId) {
      const { data: personsRow, error: pErr } = await this.supabase.service
        .from('persons')
        .select('global_person_id, event_id')
        .eq('id', personId)
        .eq('event_id', eventId)
        .maybeSingle();
      if (pErr) throw databaseFailed('the read of persons', pErr);

      const linkedGlobalId =
        (personsRow as { global_person_id: string | null } | null)?.global_person_id ?? null;
      if (linkedGlobalId) {
        resolvedGlobalId = linkedGlobalId;
        const { data: gp2 } = await this.supabase.service
          .from('global_persons')
          .select('is_referee')
          .eq('id', resolvedGlobalId)
          .maybeSingle();
        isRefereeRaw = (gp2 as { is_referee: boolean | string | null } | null)?.is_referee ?? null;
      } else if (personsRow) {
        throw new BadRequestException(
          `Participant ${personId} has no global profile — link or create one first.`,
        );
      }
    }

    if (!resolvedGlobalId) {
      throw new BadRequestException(`Global person ${personId} not found.`);
    }

    const { error: upsertError } = await this.supabase.service
      .from('event_referees')
      .upsert(
        { event_id: eventId, person_id: resolvedGlobalId },
        { onConflict: 'event_id,person_id', ignoreDuplicates: true },
      );

    if (upsertError) throw databaseFailed('the write of event_referees', upsertError);

    const alreadyReferee = isRefereeRaw === true || isRefereeRaw === 'true';
    if (!alreadyReferee) {
      await this.supabase.service
        .from('global_persons')
        .update({
          is_referee: true,
          updated_at: new Date().toISOString(),
        })
        .eq('id', resolvedGlobalId);
    }
  }

  /**
   * Remove a person as referee for an event.
   * - Refuses 409 while the referee board is locked and the person holds a duty
   *   (ADR-019: the referees were told). A person with no duty goes whatever the lock.
   * - Cascades referee_assignments cleanup defensively.
   * - Deletes the event_referees row.
   * - Tick-only: the global is_referee flag is intentionally left untouched, so a
   *   person keeps their referee tag after being removed from an event roster.
   */
  async removeEventReferee(eventId: string, personId: string, actorUserId: string): Promise<void> {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, actorUserId, 'admin');

    if (await isRefereeBoardLocked(this.supabase.service, eventId)) {
      const { data: duties, error: dutiesErr } = await this.supabase.service
        .from('referee_assignments')
        .select('id')
        .eq('event_id', eventId)
        .eq('person_id', personId)
        .limit(1);
      if (dutiesErr) throw new Error(`Could not read the referee's duties: ${dutiesErr.message}`);
      if ((duties ?? []).length > 0) throw refereeBoardLocked();
    }

    const { error: raErr } = await this.supabase.service
      .from('referee_assignments')
      .delete()
      .eq('event_id', eventId)
      .eq('person_id', personId);
    // Going on would drop the roster row and leave the person refereeing.
    if (raErr) throw new Error(`Could not remove the referee's duties: ${raErr.message}`);

    const { error: delErr } = await this.supabase.service
      .from('event_referees')
      .delete()
      .eq('event_id', eventId)
      .eq('person_id', personId);

    if (delErr) throw databaseFailed('the write of event_referees', delErr);
  }

  /**
   * Set a referee's ticked Tournaments and days (ADR-019, rulings 145-147, 149): checked and
   * stored by `referee-availability.ts`. A refused write changes nothing; a person not on the
   * roster yet is added to it.
   */
  async updateAvailability(
    eventId: string,
    personId: string,
    dto: AvailabilityPatch,
    actorUserId: string,
  ): Promise<void> {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, actorUserId, 'admin');
    const plan = await planAvailability(this.supabase.service, eventId, dto);

    const { data: existing, error: existingError } = await this.supabase.service
      .from('event_referees')
      .select('event_id')
      .eq('event_id', eventId)
      .eq('person_id', personId)
      .maybeSingle();
    if (existingError) throw new Error(`Could not read the roster row: ${existingError.message}`);

    const { error } = existing
      ? await this.supabase.service
          .from('event_referees')
          .update({ updated_at: new Date().toISOString() })
          .eq('event_id', eventId)
          .eq('person_id', personId)
      : await this.supabase.service
          .from('event_referees')
          .insert({ event_id: eventId, person_id: personId });
    if (error) throw databaseFailed('the write of event_referees', error);

    await applyAvailability(this.supabase.service, eventId, personId, plan);
  }

  /**
   * Enriched referees list for the Referees page.
   * Returns one EventRefereeRow per (event, user) in event_referees.
   */
  async listEventReferees(eventId: string, actorUserId: string): Promise<EventRefereeRow[]> {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, actorUserId, 'read_only');

    // 1. Load event_referees rows — post-0063, person_id is the only identity.
    const { data: refRows, error: refError } = await this.supabase.service
      .from('event_referees')
      .select('person_id')
      .eq('event_id', eventId);

    if (refError) throw databaseFailed('the read of event_referees', refError);
    const rows = (refRows ?? []) as Array<{ person_id: string }>;

    if (rows.length === 0) return [];

    const personIds = rows.map((r) => r.person_id);

    // 2. Active qualifications for this event, keyed on person_id.
    const qualsByPerson = new Map<string, Array<{ skillId: string; rating: number | null }>>();
    const { data: qualRows, error: qualError } = await this.supabase.service
      .from('referee_qualifications')
      .select('person_id, role, rating')
      .eq('event_id', eventId)
      .eq('active', true)
      .in('person_id', personIds);
    if (qualError) throw databaseFailed('the read of referee_qualifications', qualError);
    for (const q of (qualRows ?? []) as Array<{
      person_id: string;
      role: string;
      rating: number | null;
    }>) {
      const list = qualsByPerson.get(q.person_id) ?? [];
      list.push({ skillId: q.role, rating: q.rating ?? null });
      qualsByPerson.set(q.person_id, list);
    }

    // 3. Display info from global_persons.
    const gpById = new Map<
      string,
      {
        id: string;
        claimed_by_user_id: string | null;
        given_name: string;
        family_name: string;
        display_name: string;
        club_id: string | null;
      }
    >();
    const { data: gpRows } = await this.supabase.service
      .from('global_persons')
      .select('id, claimed_by_user_id, given_name, family_name, display_name, club_id')
      .in('id', personIds);
    for (const gp of (gpRows ?? []) as Array<{
      id: string;
      claimed_by_user_id: string | null;
      given_name: string;
      family_name: string;
      display_name: string;
      club_id: string | null;
    }>) {
      gpById.set(gp.id, gp);
    }

    // 4. Club labels.
    const clubIds = Array.from(
      new Set(
        Array.from(gpById.values())
          .map((p) => p.club_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    let clubsById = new Map<string, string>();
    if (clubIds.length) {
      const { data: clubsData } = await this.supabase.service
        .from('clubs')
        .select('id, name')
        .in('id', clubIds);
      clubsById = new Map(
        ((clubsData ?? []) as Array<{ id: string; name: string | null }>)
          .filter((c) => c.name !== null)
          .map((c) => [c.id, c.name as string]),
      );
    }

    // 5. Assignment counts per person per tournament.
    const assignmentMap = await this.countAssignmentsByReferee(eventId);

    // 6. What each referee ticked, as the board reads it (ruling 145).
    const declared = await loadDeclaredAvailability(this.supabase.service, eventId);

    return rows.map((r) => {
      const gp = gpById.get(r.person_id) ?? null;
      // Blank when no name is known: the page words it (`nameOrUnknown`), never the id.
      const displayName = rosterDisplayName(gp);
      const qualifications = qualsByPerson.get(r.person_id) ?? [];
      const personAssignments = assignmentMap.get(r.person_id);

      const assignments: Array<{
        tournamentId: string;
        tournamentName: string;
        matchCount: number;
      }> = [];
      let totalMatchCount = 0;

      if (personAssignments) {
        for (const [tournamentId, info] of personAssignments.byTournament) {
          assignments.push({
            tournamentId,
            tournamentName: info.tournamentName,
            matchCount: info.count,
          });
          totalMatchCount += info.count;
        }
      }

      const clubId = gp?.club_id ?? null;
      const claimedUserId = gp?.claimed_by_user_id ?? null;
      return {
        personId: r.person_id,
        userId: claimedUserId,
        unclaimed: claimedUserId === null,
        displayName,
        clubLabel: clubId ? (clubsById.get(clubId) ?? null) : null,
        qualifications,
        tournamentIds: declared.get(r.person_id)?.tournamentIds ?? [],
        days: declared.get(r.person_id)?.days ?? [],
        assignments,
        totalMatchCount,
      };
    });
  }

  // ── Private helpers ───────────────────────────────────────────────────────────

  private async getEvent(eventId: string): Promise<{ id: string; organization_id: string }> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('id, organization_id')
      .eq('id', eventId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of events', error);
    if (!data) throw new NotFoundException(`Event ${eventId} not found`);
    return data as { id: string; organization_id: string };
  }

  /**
   * Per-referee, per-Tournament bout counts over the whole Event, from the referee duties
   * (`referee_assignments`, scope_type = 'match' | 'pool'):
   *   - 'match' → its one bout; tournament resolved via match → phase → tournament
   *   - 'pool'  → every bout of that pool; tournament resolved via pool → phase → tournament
   * A (bout, person) pair counts once. Bouts with no time yet count too: the roster answers
   * "how much in total", the daily cap "how much that day" (ruling 141, ADR-019).
   */
  private async countAssignmentsByReferee(
    eventId: string,
  ): Promise<
    Map<
      string,
      { byTournament: Map<string, { tournamentName: string; count: number }>; totalMatches: number }
    >
  > {
    const result = new Map<
      string,
      { byTournament: Map<string, { tournamentName: string; count: number }>; totalMatches: number }
    >();

    // ── Step 1: resolve phases → tournaments for this event ───────────────────
    const { data: tournamentRows, error: tErr } = await this.supabase.service
      .from('tournaments')
      .select('id, name')
      .eq('event_id', eventId);

    if (tErr) throw databaseFailed('the read of tournaments', tErr);
    const tournaments = (tournamentRows ?? []) as Array<{ id: string; name: string }>;
    if (tournaments.length === 0) return result;

    const tournamentIds = tournaments.map((t) => t.id);
    const tournamentNameById = new Map(tournaments.map((t) => [t.id, t.name]));

    const { data: phaseRows, error: phErr } = await this.supabase.service
      .from('phases')
      .select('id, tournament_id')
      .in('tournament_id', tournamentIds);

    if (phErr) throw databaseFailed('the read of phases', phErr);
    const phases = (phaseRows ?? []) as Array<{ id: string; tournament_id: string }>;
    const phaseToTournament = new Map(phases.map((p) => [p.id, p.tournament_id]));
    const phaseIds = phases.map((p) => p.id);

    if (phaseIds.length === 0) return result;

    // ── Step 2: load pools → resolve pool → tournament ────────────────────────
    const { data: poolRows, error: plErr } = await this.supabase.service
      .from('pools')
      .select('id, phase_id')
      .in('phase_id', phaseIds);

    if (plErr) throw databaseFailed('the read of pools', plErr);
    const pools = (poolRows ?? []) as Array<{ id: string; phase_id: string }>;
    const poolToTournament = new Map<string, string>();
    for (const pool of pools) {
      const tid = phaseToTournament.get(pool.phase_id);
      if (tid) poolToTournament.set(pool.id, tid);
    }

    // ── Step 3: load matches (bout → tournament, pool → bouts) ───────────────
    // This read and the duties' below are paged (ruling 1138): PostgREST cuts a read at 1000 rows
    // and says nothing, and the roster would show a referee fewer bouts than they have.
    const matches = await readEveryRowOfListOrFault<{
      id: string;
      phase_id: string;
      pool_id: string | null;
    }>('the read of matches', phaseIds, (ids) =>
      this.supabase.service.from('matches').select('id, phase_id, pool_id').in('phase_id', ids),
    );

    const matchToTournament = new Map<string, string>();
    for (const m of matches) {
      const tid = phaseToTournament.get(m.phase_id);
      if (tid) matchToTournament.set(m.id, tid);
    }

    // ── Step 4: load referee_assignments for this event ───────────────────────
    // 'lice' scope assignments are intentionally excluded: they cover a full session/day,
    // not a determinate match list, so they don't contribute to per-tournament match counts.
    const assignments = await readEveryRowOfListOrFault<{
      id: string;
      person_id: string;
      scope_type: string;
      pool_id: string | null;
      match_id: string | null;
    }>('the read of referee_assignments', ['pool', 'match'], (scopes) =>
      this.supabase.service
        .from('referee_assignments')
        .select('id, person_id, scope_type, pool_id, match_id')
        .eq('event_id', eventId)
        .in('scope_type', scopes),
    );

    // ── Step 5: matches per pool (for pool-scoped assignments) ────────────────
    const matchesPerPool = new Map<string, string[]>();
    for (const m of matches) {
      if (m.pool_id) {
        const list = matchesPerPool.get(m.pool_id) ?? [];
        list.push(m.id);
        matchesPerPool.set(m.pool_id, list);
      }
    }

    // ── Step 6: accumulate counts with deduplication ──────────────────────────
    // Key: `${matchId}:${personId}` — counts each match at most once per referee.
    const seen = new Set<string>();

    const addCount = (personId: string, matchId: string, tournamentId: string) => {
      const key = `${matchId}:${personId}`;
      if (seen.has(key)) return;
      seen.add(key);

      let entry = result.get(personId);
      if (!entry) {
        entry = { byTournament: new Map(), totalMatches: 0 };
        result.set(personId, entry);
      }
      const tName = tournamentNameById.get(tournamentId) ?? tournamentId;
      const tEntry = entry.byTournament.get(tournamentId) ?? {
        tournamentName: tName,
        count: 0,
      };
      tEntry.count += 1;
      entry.byTournament.set(tournamentId, tEntry);
      entry.totalMatches += 1;
    };

    // person_id is a global_persons.id (post-0063).
    for (const a of assignments) {
      if (a.scope_type === 'match' && a.match_id) {
        const tid = matchToTournament.get(a.match_id);
        if (tid) addCount(a.person_id, a.match_id, tid);
      } else if (a.scope_type === 'pool' && a.pool_id) {
        const tid = poolToTournament.get(a.pool_id);
        if (!tid) continue;
        const poolMatchIds = matchesPerPool.get(a.pool_id) ?? [];
        for (const matchId of poolMatchIds) {
          addCount(a.person_id, matchId, tid);
        }
      }
    }

    return result;
  }

  private map(r: Record<string, unknown>): RefereeQualification {
    return {
      id: r['id'] as string,
      eventId: r['event_id'] as string,
      personId: r['person_id'] as string,
      role: r['role'] as RefereeRole,
      rating: (r['rating'] as number | null) ?? null,
      active: Boolean(r['active']),
      createdAt: r['created_at'] as string,
    };
  }

  private mapSkill(r: Record<string, unknown>): RefereeSkill {
    return {
      id: r['id'] as string,
      eventId: (r['event_id'] as string | null) ?? null,
      name: r['name'] as string,
      color: r['color'] as string,
      isSystem: Boolean(r['is_system']),
      sortOrder: (r['sort_order'] as number) ?? 0,
      description: typeof r['description'] === 'string' ? (r['description'] as string) : '',
      // Default false — listEventSkills overrides with per-event lookup.
      isHidden: false,
      createdAt: r['created_at'] as string,
      updatedAt: r['updated_at'] as string,
    };
  }
}
