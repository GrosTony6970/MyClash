import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  canReadEvent,
  canReadTournament,
  type CompetitionEvent,
  type PublicReader,
} from '../../common/auth/competition-visibility';
import { eventNotFound } from '../../common/auth/event-read-gate';
import { SupabaseService } from '../supabase/supabase.service';
import { OrganizationsService } from '../organizations/organizations.service';
// Value import, not `import type` — `import type` erases the DI metadata.
import { MatchAlertRefresherService } from '../notifications/match-alert-refresher.service';
import { withAreaLeaves } from './venue-area-leaves';
import { venueCopies } from './venue-copies';
import type {
  CreateVenueAreaDto,
  CreateVenueDto,
  CreateVenueLiceDto,
  UpdateVenueLiceDto,
  UpdateVenueAreaDto,
  UpdateVenueDto,
} from './dto/venues.dto';
import { databaseFailed, isUniqueViolation } from '../../common/database-failed';
import type { PoolRound } from '@myclash/types/tournament-format';
import { noPhaseVenues, type TournamentPhaseVenues } from './phase-venues';
import {
  boutsToMove,
  phaseIdsToMove,
  phaseVenueWrites,
  readPhaseVenues,
  storedPhaseVenue,
  writePhaseVenue,
  type PhaseVenueAssignments,
  type PhaseVenueKind,
} from './phase-venue-writes';

type Row = Record<string, unknown>;

/**
 * Venues — org-level catalogue of physical locations reusable
 * across many events. CRUD is org-admin gated. Deletion refuses
 * while any lice or workshop_session still references the venue;
 * the operator must detach those first.
 */
@Injectable()
export class VenuesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    // Optional like its neighbours elsewhere: several tests build this service
    // by hand. Moving a phase to a venue re-pistes its fights, and the alert
    // bodies name the piste.
    @Optional()
    private readonly matchAlerts?: MatchAlertRefresherService,
  ) {}

  // ── Venues ──────────────────────────────────────────────────────────────────

  /** A club's venue catalogue — for any member of the club (operator ruling 77). */
  async listForOrgMember(organizationId: string, userId: string) {
    await this.orgs.assertOrgRole(organizationId, userId, 'read_only');
    return this.listForOrg(organizationId);
  }

  private async listForOrg(organizationId: string) {
    const { data, error } = await this.supabase.service
      .from('venues')
      .select('*, venue_areas(id, name, sort_order), venue_lices(id, name, sort_order)')
      .eq('organization_id', organizationId)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });
    if (error) throw databaseFailed('the read of venues', error);
    const venues = (data ?? []) as Array<Row>;
    if (venues.length === 0) return venues;

    // Which events each venue is used by — derived from the event's lices
    // (venue_id) and its workshop sessions (venue_id). Attached as `events`
    // so the venues catalogue can show where each venue is in play.
    const venueIds = venues.map((v) => String(v['id']));
    const eventIdsByVenue = new Map<string, Set<string>>();
    const link = (venueId: string | null, eventId: string | null) => {
      if (!venueId || !eventId) return;
      const set = eventIdsByVenue.get(venueId) ?? new Set<string>();
      set.add(eventId);
      eventIdsByVenue.set(venueId, set);
    };

    const { data: liceRows, error: liceRowsError } = await this.supabase.service
      .from('lices')
      .select('venue_id, event_id')
      .in('venue_id', venueIds);
    if (liceRowsError) throw databaseFailed('the read of lices', liceRowsError);
    for (const r of (liceRows ?? []) as Array<{
      venue_id: string | null;
      event_id: string | null;
    }>) {
      link(r.venue_id, r.event_id);
    }

    const { data: sessionRows, error: sessionRowsError } = await this.supabase.service
      .from('workshop_sessions')
      .select('venue_id, workshops!inner(event_id)')
      .in('venue_id', venueIds);
    if (sessionRowsError) throw databaseFailed('the read of workshop_sessions', sessionRowsError);
    for (const r of (sessionRows ?? []) as Array<{
      venue_id: string | null;
      workshops: { event_id: string | null } | Array<{ event_id: string | null }> | null;
    }>) {
      const w = Array.isArray(r.workshops) ? r.workshops[0] : r.workshops;
      link(r.venue_id, w?.event_id ?? null);
    }

    const { data: linkRows, error: linkRowsError } = await this.supabase.service
      .from('event_venues')
      .select('venue_id, event_id')
      .in('venue_id', venueIds);
    if (linkRowsError) throw databaseFailed('the read of event_venues', linkRowsError);
    for (const r of (linkRows ?? []) as Array<{
      venue_id: string | null;
      event_id: string | null;
    }>) {
      link(r.venue_id, r.event_id);
    }

    const allEventIds = [...new Set([...eventIdsByVenue.values()].flatMap((s) => [...s]))];
    const eventById = new Map<string, { id: string; name: string; slug: string }>();
    if (allEventIds.length > 0) {
      const { data: eventRows, error: eventRowsError } = await this.supabase.service
        .from('events')
        .select('id, name, slug')
        .in('id', allEventIds);
      if (eventRowsError) throw databaseFailed('the read of events', eventRowsError);
      for (const e of (eventRows ?? []) as Array<{ id: string; name: string; slug: string }>) {
        eventById.set(e.id, e);
      }
    }

    const listed = venues.map((v) => ({
      ...v,
      events: [...(eventIdsByVenue.get(String(v['id'])) ?? [])]
        .map((id) => eventById.get(id))
        .filter((e): e is { id: string; name: string; slug: string } => Boolean(e))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }));
    // Each area names what removing it would leave without an area (O25).
    return withAreaLeaves(this.supabase.service, listed);
  }

  /** One venue — for any member of the venue's OWN club (ruling 77). */
  async get(venueId: string, userId: string) {
    const { data, error } = await this.supabase.service
      .from('venues')
      .select('*, venue_areas(id, name, sort_order), venue_lices(id, name, sort_order)')
      .eq('id', venueId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of venues', error);
    if (!data) throw new NotFoundException(`Venue ${venueId} not found`);
    await this.orgs.assertOrgRole(String((data as Row)['organization_id']), userId, 'read_only');
    return data;
  }

  async create(organizationId: string, dto: CreateVenueDto, userId: string) {
    await this.orgs.assertOrgRole(organizationId, userId, 'admin');
    const { data, error } = await this.supabase.service
      .from('venues')
      .insert({
        organization_id: organizationId,
        name: dto.name.trim(),
        address: dto.address?.trim() ?? null,
        hosts_tournament: dto.hostsTournament ?? true,
        hosts_workshop: dto.hostsWorkshop ?? true,
        sort_order: dto.sortOrder ?? 0,
      })
      .select('*')
      .single();
    if (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`Venue name "${dto.name}" already exists in this organization`);
      throw databaseFailed('the write of venues', error);
    }
    return data;
  }

  async update(venueId: string, dto: UpdateVenueDto, userId: string) {
    const orgId = await this.assertCanManageVenue(venueId, userId);
    const updates: Row = { updated_at: new Date().toISOString() };
    if (dto.name !== undefined) updates['name'] = dto.name.trim();
    if (dto.address !== undefined) updates['address'] = dto.address?.trim() ?? null;
    if (dto.hostsTournament !== undefined) updates['hosts_tournament'] = dto.hostsTournament;
    if (dto.hostsWorkshop !== undefined) updates['hosts_workshop'] = dto.hostsWorkshop;
    if (dto.sortOrder !== undefined) updates['sort_order'] = dto.sortOrder;

    const { data, error } = await this.supabase.service
      .from('venues')
      .update(updates)
      .eq('id', venueId)
      .select('*')
      .single();
    if (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`Venue name already exists in this organization`);
      throw databaseFailed('the write of venues', error);
    }
    // organizationId from the assert step is the canonical owner; not
    // returned but available for audit consumers.
    void orgId;
    return data;
  }

  async delete(venueId: string, userId: string): Promise<void> {
    await this.assertCanManageVenue(venueId, userId);

    // Refuse if anything still points at this venue. Operators must
    // detach lices / workshop sessions first; mass-delete would
    // otherwise silently orphan whole tournament setups.
    const inUse = await this.isVenueInUse(venueId);
    if (inUse) {
      throw new ConflictException(
        `Venue is still referenced by ${inUse.detail}. Detach those first or delete them, then retry.`,
      );
    }

    const { error } = await this.supabase.service.from('venues').delete().eq('id', venueId);
    if (error) throw databaseFailed('the write of venues', error);
  }

  // ── Venue areas ─────────────────────────────────────────────────────────────

  async createArea(venueId: string, dto: CreateVenueAreaDto, userId: string) {
    await this.assertCanManageVenue(venueId, userId);
    const { data, error } = await this.supabase.service
      .from('venue_areas')
      .insert({
        venue_id: venueId,
        name: dto.name.trim(),
        sort_order: dto.sortOrder ?? 0,
      })
      .select('*')
      .single();
    if (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`Area name "${dto.name}" already exists in this venue`);
      throw databaseFailed('the write of venue_areas', error);
    }
    return data;
  }

  async updateArea(areaId: string, dto: UpdateVenueAreaDto, userId: string) {
    const venueId = await this.assertCanManageArea(areaId, userId);
    const updates: Row = {};
    if (dto.name !== undefined) updates['name'] = dto.name.trim();
    if (dto.sortOrder !== undefined) updates['sort_order'] = dto.sortOrder;

    const { data, error } = await this.supabase.service
      .from('venue_areas')
      .update(updates)
      .eq('id', areaId)
      .select('*')
      .single();
    if (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`Area name already exists in this venue`);
      throw databaseFailed('the write of venue_areas', error);
    }
    void venueId;
    return data;
  }

  async deleteArea(areaId: string, userId: string): Promise<void> {
    await this.assertCanManageArea(areaId, userId);
    const { error } = await this.supabase.service.from('venue_areas').delete().eq('id', areaId);
    if (error) throw databaseFailed('the write of venue_areas', error);
  }

  // ── Venue lices ─────────────────────────────────────────────────────────────
  // Reusable per-venue lices (pistes) for tournament-capable venues — parallel
  // to venue areas. The event wizard pre-fills an event's lices from these.

  async createLice(venueId: string, dto: CreateVenueLiceDto, userId: string) {
    await this.assertCanManageVenue(venueId, userId);
    const { data, error } = await this.supabase.service
      .from('venue_lices')
      .insert({
        venue_id: venueId,
        name: dto.name.trim(),
        sort_order: dto.sortOrder ?? 0,
      })
      .select('*')
      .single();
    if (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`Lice name "${dto.name}" already exists in this venue`);
      throw databaseFailed('the write of venue_lices', error);
    }
    return data;
  }

  async updateLice(liceId: string, dto: UpdateVenueLiceDto, userId: string) {
    await this.assertCanManageLice(liceId, userId);
    const { data, error } = await this.supabase.service
      .from('venue_lices')
      .update({ name: dto.name })
      .eq('id', liceId)
      .select('*')
      .single();
    if (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(`Lice name "${dto.name}" already exists in this venue`);
      throw databaseFailed('the write of venue_lices', error);
    }
    return data;
  }

  async deleteLice(liceId: string, userId: string): Promise<void> {
    await this.assertCanManageLice(liceId, userId);
    const { error } = await this.supabase.service.from('venue_lices').delete().eq('id', liceId);
    if (error) throw databaseFailed('the write of venue_lices', error);
  }

  // ── Event-scoped derived listing ────────────────────────────────────────────

  /**
   * `@Public()`: a draft Event answers an outsider exactly as an unknown one,
   * with no venues (rulings 81-83, 96).
   */
  async listForVisibleEvent(eventId: string, reader: PublicReader) {
    const event = await this.readableEvent('id', eventId, reader);
    return event ? this.listForEvent(event.id) : [];
  }

  /**
   * The Event behind a public read, or null when it is unknown — and when it is
   * a draft or test Event the caller may not see (ruling 97). A failed Event
   * read is a 5xx, not "unknown".
   */
  private async readableEvent(
    column: 'id' | 'slug',
    ref: string,
    reader: PublicReader,
  ): Promise<CompetitionEvent | null> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('id, status, organization_id, event_kind')
      .eq(column, ref)
      .maybeSingle();
    if (error) throw new Error(`event read failed: ${error.message}`);
    const event = data as CompetitionEvent | null;
    const deps = { supabase: this.supabase, orgs: this.orgs };
    return event && (await canReadEvent(deps, event, reader)) ? event : null;
  }

  /**
   * Distinct venues this event references via its lices or its
   * workshop sessions. Powers the event-scoped Venue tab. Unchecked: the
   * callers above decide who may read it.
   */
  private async listForEvent(eventId: string) {
    // Lices for this event → venue ids (non-null).
    const { data: liceRows, error: liceErr } = await this.supabase.service
      .from('lices')
      .select('venue_id')
      .eq('event_id', eventId)
      .not('venue_id', 'is', null);
    if (liceErr) throw databaseFailed('the read of lices', liceErr);

    // Workshop sessions for this event → venue ids. PostgREST can
    // span workshops to filter on event_id via an inner embed.
    const { data: sessionRows, error: sessionErr } = await this.supabase.service
      .from('workshop_sessions')
      .select('venue_id, workshops!inner(event_id)')
      .eq('workshops.event_id', eventId)
      .not('venue_id', 'is', null);
    if (sessionErr) throw databaseFailed('the read of workshop_sessions', sessionErr);

    // Explicit event↔venue links (may have no lices/sessions yet).
    const { data: linkRows, error: linkErr } = await this.supabase.service
      .from('event_venues')
      .select('venue_id')
      .eq('event_id', eventId);
    if (linkErr) throw databaseFailed('the read of event_venues', linkErr);

    const ids = new Set<string>();
    for (const r of (liceRows ?? []) as Array<{ venue_id: string | null }>) {
      if (r.venue_id) ids.add(r.venue_id);
    }
    for (const r of (sessionRows ?? []) as Array<{ venue_id: string | null }>) {
      if (r.venue_id) ids.add(r.venue_id);
    }
    for (const r of (linkRows ?? []) as Array<{ venue_id: string | null }>) {
      if (r.venue_id) ids.add(r.venue_id);
    }
    if (ids.size === 0) return [];

    const { data, error } = await this.supabase.service
      .from('venues')
      .select('*, venue_areas(id, name, sort_order), venue_lices(id, name, sort_order)')
      .in('id', [...ids])
      .order('name', { ascending: true });
    if (error) throw databaseFailed('the read of venues', error);
    return data ?? [];
  }

  /**
   * Public slug variant of listForEvent, for the public event page's Venues
   * section. An unknown slug and a draft the caller may not see answer the same
   * 404 (rulings 81-83).
   */
  async listForEventSlug(eventSlug: string, reader: PublicReader) {
    const event = await this.readableEvent('slug', eventSlug, reader);
    if (!event) throw eventNotFound(eventSlug);
    return this.listForEvent(event.id);
  }

  // ── Event ↔ venue links (editor reconcile) ──────────────────────────────────

  /**
   * Reconcile the set of venues an event spreads on to exactly `venueIds`
   * (org-admin). Adding a tournament-capable venue seeds the event's lices from
   * the venue's lice catalogue; removing a venue is SAFE — blocked when its
   * lices already have matches or the venue has workshop sessions for this event
   * (those venues stay linked and are returned in `blocked`).
   */
  async setEventVenues(
    eventId: string,
    venueIds: string[],
    userId: string,
  ): Promise<{ blocked: Array<{ venueId: string; reason: string }> }> {
    const { data: event, error: evErr } = await this.supabase.service
      .from('events')
      .select('id, organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (evErr) throw databaseFailed('the read of events', evErr);
    if (!event) throw new NotFoundException(`Event ${eventId} not found`);
    const orgId = String((event as Row)['organization_id']);
    await this.orgs.assertOrgRole(orgId, userId, 'admin');

    // Only venues in this org are valid targets.
    const { data: orgVenues, error: orgVenuesErr } = await this.supabase.service
      .from('venues')
      .select('id, hosts_tournament')
      .eq('organization_id', orgId);
    // A fault is not "no such venue": every venue of the Event would be removed.
    if (orgVenuesErr) throw databaseFailed('the read of venues', orgVenuesErr);
    const orgVenueById = new Map(
      ((orgVenues ?? []) as Array<{ id: string; hosts_tournament: boolean }>).map((v) => [
        String(v.id),
        v,
      ]),
    );
    const requested = [...new Set(venueIds.filter((id) => orgVenueById.has(id)))];
    const requestedSet = new Set(requested);

    // Current effective venues = explicit links ∪ lice venues ∪ session venues.
    const current = new Set<string>();
    const collect = (rows: unknown, key: string) => {
      for (const r of (rows ?? []) as Array<Record<string, unknown>>) {
        const id = r[key];
        if (typeof id === 'string') current.add(id);
      }
    };
    const { data: links, error: linksErr } = await this.supabase.service
      .from('event_venues')
      .select('venue_id')
      .eq('event_id', eventId);
    if (linksErr) throw databaseFailed('the read of event_venues', linksErr);
    collect(links, 'venue_id');
    const { data: liceVenues, error: liceVenuesErr } = await this.supabase.service
      .from('lices')
      .select('venue_id')
      .eq('event_id', eventId)
      .not('venue_id', 'is', null);
    if (liceVenuesErr) throw databaseFailed('the read of lices', liceVenuesErr);
    collect(liceVenues, 'venue_id');
    const { data: sessVenues, error: sessVenuesErr } = await this.supabase.service
      .from('workshop_sessions')
      .select('venue_id, workshops!inner(event_id)')
      .eq('workshops.event_id', eventId)
      .not('venue_id', 'is', null);
    if (sessVenuesErr) throw databaseFailed('the read of workshop_sessions', sessVenuesErr);
    collect(sessVenues, 'venue_id');

    const toAdd = requested.filter((id) => !current.has(id));
    const toRemove = [...current].filter((id) => !requestedSet.has(id));
    const blocked: Array<{ venueId: string; reason: string }> = [];

    // Each read strict: a fault read as "no bouts, no sessions" deleted the pistes of a venue in use,
    // with the referee duties on them.
    for (const venueId of toRemove) {
      const { data: liceIdRows, error: liceIdsErr } = await this.supabase.service
        .from('lices')
        .select('id')
        .eq('event_id', eventId)
        .eq('venue_id', venueId);
      if (liceIdsErr) throw databaseFailed('the read of lices', liceIdsErr);
      const liceIds = ((liceIdRows ?? []) as Array<{ id: string }>).map((r) => String(r.id));
      let hasMatches = false;
      if (liceIds.length > 0) {
        const { count, error: boutsErr } = await this.supabase.service
          .from('matches')
          .select('id', { count: 'exact', head: true })
          .in('lice_id', liceIds);
        if (boutsErr) throw databaseFailed('the read of matches', boutsErr);
        hasMatches = (count ?? 0) > 0;
      }
      const { count: sessCount, error: sessErr } = await this.supabase.service
        .from('workshop_sessions')
        .select('id, workshops!inner(event_id)', { count: 'exact', head: true })
        .eq('workshops.event_id', eventId)
        .eq('venue_id', venueId);
      if (sessErr) throw databaseFailed('the read of workshop_sessions', sessErr);
      if (hasMatches || (sessCount ?? 0) > 0) {
        blocked.push({ venueId, reason: hasMatches ? 'scheduled matches' : 'workshop sessions' });
        continue;
      }
      // Safe: drop the explicit link + the event's (match-free) lices there.
      const unlinked = await this.supabase.service
        .from('event_venues')
        .delete()
        .eq('event_id', eventId)
        .eq('venue_id', venueId);
      if (unlinked.error) throw databaseFailed('the write of event_venues', unlinked.error);
      if (liceIds.length > 0) {
        const dropped = await this.supabase.service
          .from('lices')
          .delete()
          .eq('event_id', eventId)
          .eq('venue_id', venueId);
        if (dropped.error) throw databaseFailed('the write of lices', dropped.error);
      }
    }

    // The pistes first: a venue linked with no piste would read as already there, and no later save
    // would copy its catalogue. One with its pistes and no link is of the Event all the same.
    for (const venueId of toAdd) {
      const hostsTournament = Boolean(orgVenueById.get(venueId)?.hosts_tournament);
      await this.seedLices(eventId, { id: venueId, hostsTournament });
      await this.linkVenue(eventId, venueId);
    }

    return { blocked };
  }

  /**
   * Idempotently link a single venue to an event (`event_venues`) and, for a
   * tournament-capable venue with none yet, seed the event's lices from the
   * venue's lice catalogue. Used when a tournament phase is assigned a venue so
   * the venue counts as part of the event and has pistes to schedule on. Asserts
   * the venue belongs to the event's org; the caller does the org-role check.
   */
  async ensureEventVenueLinked(eventId: string, venueId: string): Promise<void> {
    const { data: event, error: evErr } = await this.supabase.service
      .from('events')
      .select('id, organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (evErr) throw databaseFailed('the read of events', evErr);
    if (!event) throw new NotFoundException(`Event ${eventId} not found`);
    const orgId = String((event as Row)['organization_id']);

    const { data: venue, error: vErr } = await this.supabase.service
      .from('venues')
      .select('id, organization_id, hosts_tournament')
      .eq('id', venueId)
      .maybeSingle();
    if (vErr) throw databaseFailed('the read of venues', vErr);
    if (!venue) throw new NotFoundException(`Venue ${venueId} not found`);
    if (String((venue as Row)['organization_id']) !== orgId) {
      throw new BadRequestException('Venue belongs to a different organization');
    }

    // The pistes first, as `setEventVenues` (ruling 1057, review m2): a failed copy leaves no
    // link, and the next call copies them (`seedLices` copies only while the Event has none).
    const hostsTournament = Boolean((venue as Row)['hosts_tournament']);
    await this.seedLices(eventId, { id: venueId, hostsTournament });

    // Link (idempotent on UNIQUE(event_id, venue_id)).
    const { count: linkCount, error: linkErr } = await this.supabase.service
      .from('event_venues')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('venue_id', venueId);
    if (linkErr) throw databaseFailed('the read of event_venues', linkErr);
    if ((linkCount ?? 0) === 0) await this.linkVenue(eventId, venueId);
  }

  /** A link another save wrote meanwhile (23505) is the link asked for. */
  private async linkVenue(eventId: string, venueId: string): Promise<void> {
    const { error } = await this.supabase.service
      .from('event_venues')
      .insert({ event_id: eventId, venue_id: venueId });
    if (error && error.code !== '23505') throw databaseFailed('the write of event_venues', error);
  }

  /**
   * Seed the event's lices from a tournament venue's catalogue (once): what `venueCopies` answers,
   * the rule Claude's venue draft shows (review m3).
   */
  private async seedLices(
    eventId: string,
    venue: { id: string; hostsTournament: boolean },
  ): Promise<void> {
    const rows = await venueCopies(this.supabase.service, eventId, venue);
    if (rows.length === 0) return;
    const { error } = await this.supabase.service.from('lices').insert(
      rows.map((l, index) => ({
        event_id: eventId,
        venue_id: venue.id,
        name: l.name,
        sort_order: l.sort_order ?? index,
      })),
    );
    if (error) throw databaseFailed('the write of lices', error);
  }

  // ── Tournament phase venues (pools / bracket can live at different venues) ────

  /**
   * The venue each phase-type of a tournament is assigned to run at. `@Public()`:
   * a Tournament hidden from the caller (a draft Event, or a Tournament not
   * published, running or completed) answers no venues, as an unknown one does
   * (rulings 81-83, 96).
   */
  async getTournamentPhaseVenues(
    tournamentId: string,
    reader: PublicReader,
  ): Promise<TournamentPhaseVenues> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    if (!(await canReadTournament(deps, tournamentId, reader))) return noPhaseVenues();
    return readPhaseVenues(this.supabase.service, tournamentId);
  }

  /**
   * Set a tournament's per-phase venue (org-admin), one per pool round (0314). An omitted round
   * or kind is left unchanged; `null` clears it. Assigning a venue links it to the event +
   * seeds its lices (via {@link ensureEventVenueLinked}) so the phase has pistes
   * to schedule on. This stores intent only — existing matches are not moved.
   */
  async setTournamentPhaseVenues(
    tournamentId: string,
    assignments: PhaseVenueAssignments,
    userId: string,
  ): Promise<TournamentPhaseVenues> {
    const { data: tournament, error: tErr } = await this.supabase.service
      .from('tournaments')
      .select('id, event_id')
      .eq('id', tournamentId)
      .maybeSingle();
    if (tErr) throw databaseFailed('the read of tournaments', tErr);
    if (!tournament) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    const eventId = String((tournament as Row)['event_id']);

    const { data: event, error: evErr } = await this.supabase.service
      .from('events')
      .select('id, organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (evErr) throw databaseFailed('the read of events', evErr);
    if (!event) throw new NotFoundException(`Event ${eventId} not found`);
    const orgId = String((event as Row)['organization_id']);
    await this.orgs.assertOrgRole(orgId, userId, 'admin');

    // Validate any provided venue belongs to this org.
    const writes = phaseVenueWrites(assignments);
    const requestedVenueIds = writes.flatMap((w) => (w.venueId === null ? [] : [w.venueId]));
    if (requestedVenueIds.length > 0) {
      const { data: orgVenues, error: venuesErr } = await this.supabase.service
        .from('venues')
        .select('id')
        .eq('organization_id', orgId)
        .in('id', requestedVenueIds);
      if (venuesErr) throw databaseFailed('the read of venues', venuesErr);
      const valid = new Set(((orgVenues ?? []) as Array<{ id: string }>).map((v) => String(v.id)));
      for (const id of requestedVenueIds) {
        if (!valid.has(id)) {
          throw new BadRequestException(`Venue ${id} is not in this organization`);
        }
      }
    }

    for (const write of writes) {
      await writePhaseVenue(this.supabase.service, tournamentId, write);
      // Make the venue part of the event + give the phase pistes to schedule on.
      if (write.venueId !== null) await this.ensureEventVenueLinked(eventId, write.venueId);
    }

    return readPhaseVenues(this.supabase.service, tournamentId);
  }

  /**
   * "Move now": re-point a phase-kind's EXISTING matches onto its assigned
   * venue's lices (round-robin, preserving scheduled_at), org-admin. This is the
   * explicit, on-demand counterpart to the intent stored by
   * {@link setTournamentPhaseVenues} — it never runs automatically. 'finals'
   * run with the bracket, so the kinds are pool | swiss | bracket. A pool move moves the bouts
   * of one pool round, with its own venue (0314).
   */
  async applyTournamentPhaseVenue(
    tournamentId: string,
    kind: PhaseVenueKind,
    userId: string,
    poolRound: PoolRound = 1,
  ): Promise<{ moved: number; venueId: string }> {
    const { data: tournament, error: tErr } = await this.supabase.service
      .from('tournaments')
      .select('id, event_id')
      .eq('id', tournamentId)
      .maybeSingle();
    if (tErr) throw databaseFailed('the read of tournaments', tErr);
    if (!tournament) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    const eventId = String((tournament as Row)['event_id']);

    const { data: event, error: evErr } = await this.supabase.service
      .from('events')
      .select('id, organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (evErr) throw databaseFailed('the read of events', evErr);
    if (!event) throw new NotFoundException(`Event ${eventId} not found`);
    await this.orgs.assertOrgRole(String((event as Row)['organization_id']), userId, 'admin');

    const db = this.supabase.service;
    const round = kind === 'pool' ? poolRound : 1;
    const venueId = await storedPhaseVenue(db, tournamentId, kind, round);
    if (!venueId) throw new BadRequestException(`No ${kind} venue is assigned for this tournament`);

    const phaseIds = await phaseIdsToMove(db, tournamentId, kind, round);
    if (phaseIds.length === 0) return { moved: 0, venueId };

    // Target lices = the event's lices at the assigned venue.
    const { data: liceRows, error: licesErr } = await db
      .from('lices')
      .select('id, sort_order')
      .eq('event_id', eventId)
      .eq('venue_id', venueId)
      .order('sort_order', { ascending: true });
    if (licesErr) throw databaseFailed('the read of lices', licesErr);
    const venueLiceIds = ((liceRows ?? []) as Array<{ id: string }>).map((l) => String(l.id));
    if (venueLiceIds.length === 0) {
      throw new BadRequestException('The assigned venue has no lices in this event');
    }

    const matches = (await boutsToMove(db, phaseIds)).slice().sort((a, b) => {
      const sa = a.scheduled_at ?? '';
      const sb = b.scheduled_at ?? '';
      if (sa !== sb) return sa < sb ? -1 : 1;
      return a.id < b.id ? -1 : 1;
    });
    if (matches.length === 0) return { moved: 0, venueId };

    // Round-robin across the venue's lices → one UPDATE per target lice.
    const bucket = new Map<string, string[]>();
    matches.forEach((m, i) => {
      const liceId = venueLiceIds[i % venueLiceIds.length];
      if (!liceId) return;
      const list = bucket.get(liceId) ?? [];
      list.push(m.id);
      bucket.set(liceId, list);
    });
    for (const [liceId, ids] of bucket) {
      const { error } = await this.supabase.service
        .from('matches')
        .update({ lice_id: liceId })
        .in('id', ids);
      if (error) throw databaseFailed('the write of matches', error);
    }

    // The time did not move, only the piste — and a queued alert names the
    // piste too ("… fights in 10 min … on Piste 3"). The body is frozen when
    // the job is enqueued, so a piste-only move leaves it naming a piste the
    // fight is no longer on, with a time that is still right. Nothing looks
    // broken, which is why this went unnoticed.
    await this.matchAlerts?.refresh(matches.map((m) => m.id));

    return { moved: matches.length, venueId };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  private async assertCanManageVenue(venueId: string, userId: string): Promise<string> {
    const { data: venue, error } = await this.supabase.service
      .from('venues')
      .select('organization_id')
      .eq('id', venueId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of venues', error);
    if (!venue) throw new NotFoundException(`Venue ${venueId} not found`);
    const organizationId = String((venue as Row)['organization_id']);
    await this.orgs.assertOrgRole(organizationId, userId, 'admin');
    return organizationId;
  }

  private async assertCanManageArea(areaId: string, userId: string): Promise<string> {
    const { data: area, error } = await this.supabase.service
      .from('venue_areas')
      .select('venue_id, venues!inner(organization_id)')
      .eq('id', areaId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of venue_areas', error);
    if (!area) throw new NotFoundException(`Area ${areaId} not found`);
    const venueId = String((area as Row)['venue_id']);
    const venue = (area as Row)['venues'] as Row | null;
    const organizationId = venue ? String(venue['organization_id']) : '';
    await this.orgs.assertOrgRole(organizationId, userId, 'admin');
    return venueId;
  }

  private async assertCanManageLice(liceId: string, userId: string): Promise<string> {
    const { data: lice, error } = await this.supabase.service
      .from('venue_lices')
      .select('venue_id, venues!inner(organization_id)')
      .eq('id', liceId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of venue_lices', error);
    if (!lice) throw new NotFoundException(`Lice ${liceId} not found`);
    const venueId = String((lice as Row)['venue_id']);
    const venue = (lice as Row)['venues'] as Row | null;
    const organizationId = venue ? String(venue['organization_id']) : '';
    await this.orgs.assertOrgRole(organizationId, userId, 'admin');
    return venueId;
  }

  private async isVenueInUse(venueId: string): Promise<{ detail: string } | null> {
    const { count: liceCount, error: liceErr } = await this.supabase.service
      .from('lices')
      .select('id', { count: 'exact', head: true })
      .eq('venue_id', venueId);
    if (liceErr) throw databaseFailed('the read of lices', liceErr);
    const { count: sessionCount, error: sessionErr } = await this.supabase.service
      .from('workshop_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('venue_id', venueId);
    if (sessionErr) throw databaseFailed('the read of workshop_sessions', sessionErr);

    const parts: string[] = [];
    if ((liceCount ?? 0) > 0) parts.push(`${liceCount} lice(s)`);
    if ((sessionCount ?? 0) > 0) parts.push(`${sessionCount} workshop session(s)`);
    if (parts.length === 0) return null;
    return { detail: parts.join(' and ') };
  }
}
