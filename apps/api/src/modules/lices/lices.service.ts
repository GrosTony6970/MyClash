import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
// Value import, not `import type` — `import type` erases the DI metadata and
// the dependency arrives undefined at runtime.
import { OrganizationsService } from '../organizations/organizations.service';
import { assertCanManageEvent, assertCanManageLice } from '../../common/auth/event-authz';
import { assertCanReadEvent } from '../../common/auth/event-read-gate';
import type { CreateLiceDto, UpdateLiceDto } from './dto/lices.dto';
import { databaseFailed } from '../../common/database-failed';
import { FOUGHT_PISTE, hasFoughtBout } from './piste-bouts';

type Row = Record<string, unknown>;

@Injectable()
export class LicesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /** Shape `event-authz` needs, for both the writes and the public read. */
  private get authz() {
    return { supabase: this.supabase, orgs: this.orgs };
  }

  /**
   * `@Public()`, gated on event visibility: the piste layout of an event that
   * has not been announced yet is the organiser's, not the internet's.
   */
  async list(eventId: string, resolveUserId: () => Promise<string>) {
    await assertCanReadEvent(this.authz, eventId, resolveUserId);
    // Project the joined venue (id + name) and area so the schedule grid,
    // venues page and public display picker can group lice columns under
    // a venue/area header without a second round-trip.
    const { data, error } = await this.supabase.service
      .from('lices')
      .select('*, venues(id, name), venue_areas(id, name)')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true });

    if (error) throw databaseFailed('the read of lices', error);
    return data ?? [];
  }

  async create(eventId: string, dto: CreateLiceDto, userId: string) {
    await assertCanManageEvent(this.authz, eventId, userId);
    if (dto.venueId) {
      await this.assertVenueBelongsToEventsOrg(dto.venueId, eventId);
    }
    if (dto.areaId) {
      await this.assertAreaBelongsToVenue(dto.areaId, dto.venueId ?? null);
    }
    const { data, error } = await this.supabase.service
      .from('lices')
      .insert({
        event_id: eventId,
        venue_id: dto.venueId ?? null,
        area_id: dto.areaId ?? null,
        name: dto.name.trim(),
        location_label: dto.locationLabel ?? null,
        color_hex: dto.colorHex ?? null,
        sort_order: dto.sortOrder ?? 0,
      })
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of lices', error);
    return data;
  }

  /**
   * Several pistes at once (Claude's `create_lices`, ruling 1057 choice 6): each a name and a
   * colour or none, with no venue, after the Event's last piste in the order given. One insert, so
   * a refusal writes none of them. The editor bar, as `create`. The caller has checked each name
   * and colour by the DTO's own rules (`liceNameSchema`, `liceColorSchema`).
   *
   * The races: two adds at once each read the same last `sort_order`, so their pistes share sort
   * orders. Nothing breaks: the list then gives equal ones in no set order between them, and the
   * piste placement editor orders them by name. Two adds at once (the draft page and Claude, or two
   * admins) can both pass the caller's name check, then both write the same name: the database
   * holds no unique piste name, so Claude's one-name rule is best-effort.
   */
  async createMany(
    eventId: string,
    lices: ReadonlyArray<{ name: string; colorHex: string | null }>,
    userId: string,
  ) {
    await assertCanManageEvent(this.authz, eventId, userId);
    const { data: last, error: readError } = await this.supabase.service
      .from('lices')
      .select('sort_order')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of lices', readError);
    const first = last ? Number((last as Row)['sort_order']) + 1 : 0;
    const { data, error } = await this.supabase.service
      .from('lices')
      .insert(
        lices.map((lice, index) => ({
          event_id: eventId,
          name: lice.name.trim(),
          color_hex: lice.colorHex,
          sort_order: first + index,
        })),
      )
      .select('*');
    if (error) throw databaseFailed('the write of lices', error);
    return data ?? [];
  }

  async update(liceId: string, dto: UpdateLiceDto, userId: string) {
    await assertCanManageLice(this.authz, liceId, userId);
    const updates: Row = {};
    if (dto.name !== undefined) updates['name'] = dto.name.trim();
    if (dto.locationLabel !== undefined) updates['location_label'] = dto.locationLabel;
    if (dto.colorHex !== undefined) updates['color_hex'] = dto.colorHex;
    if (dto.sortOrder !== undefined) updates['sort_order'] = dto.sortOrder;
    if (dto.venueId !== undefined) updates['venue_id'] = dto.venueId;
    if (dto.areaId !== undefined) updates['area_id'] = dto.areaId;

    if (dto.venueId !== undefined || dto.areaId !== undefined) {
      await this.applyPlacementRules(liceId, dto, updates);
    }

    const { data, error } = await this.supabase.service
      .from('lices')
      .update(updates)
      .eq('id', liceId)
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of lices', error);
    if (!data) throw new NotFoundException(`Lice ${liceId} not found`);
    return data;
  }

  /**
   * Validates a venue/area move and mutates `updates` with the fallout.
   *
   * The area is only meaningful relative to a venue, and a PATCH can move
   * either one — or only one. So the venue an incoming area is checked
   * against is the EFFECTIVE venue: the one in this payload if it names
   * one, otherwise the one the lice already has. Checking `dto.venueId`
   * alone would wave through an area from a foreign hall on any
   * area-only PATCH.
   */
  private async applyPlacementRules(
    liceId: string,
    dto: UpdateLiceDto,
    updates: Row,
  ): Promise<void> {
    const { data: liceRow, error: liceRowError } = await this.supabase.service
      .from('lices')
      .select('event_id, venue_id')
      .eq('id', liceId)
      .maybeSingle();
    if (liceRowError) throw databaseFailed('the read of lices', liceRowError);
    if (!liceRow) throw new NotFoundException(`Lice ${liceId} not found`);

    if (dto.venueId) {
      await this.assertVenueBelongsToEventsOrg(dto.venueId, String((liceRow as Row)['event_id']));
    }

    const effectiveVenueId =
      dto.venueId !== undefined
        ? (dto.venueId ?? null)
        : ((liceRow as Row)['venue_id'] as string | null);

    if (dto.areaId) {
      await this.assertAreaBelongsToVenue(dto.areaId, effectiveVenueId);
    }

    // Detaching the venue strands the area in a hall the lice no longer
    // stands in, so it goes with it — even when the caller said nothing
    // about the area.
    if (effectiveVenueId === null) updates['area_id'] = null;
  }

  /**
   * Destructive beyond this row: `matches.lice_id` is ON DELETE SET NULL, so dropping a piste
   * unschedules every bout on it. A piste where a bout has been fought is refused, at every door
   * (409 `lice_has_started_bouts`, ruling 1057 choice 3): its results name it. A voided bout
   * blocks nothing.
   *
   * The race: a bout started between the check and the delete loses its piste, as a bout not
   * started does. The check and the delete are two requests; nothing locks the piste between.
   */
  async delete(liceId: string, userId: string) {
    await assertCanManageLice(this.authz, liceId, userId);
    if (await hasFoughtBout(this.supabase.service, liceId)) {
      throw new ConflictException({ ...FOUGHT_PISTE });
    }
    const { error } = await this.supabase.service.from('lices').delete().eq('id', liceId);

    if (error) throw databaseFailed('the write of lices', error);
  }

  /**
   * Refuses if the picked venue's organization doesn't match the
   * event's organization — closes the cross-org reference loophole.
   */
  private async assertVenueBelongsToEventsOrg(venueId: string, eventId: string): Promise<void> {
    const { data: venue, error: venueError } = await this.supabase.service
      .from('venues')
      .select('organization_id')
      .eq('id', venueId)
      .maybeSingle();
    if (venueError) throw databaseFailed('the read of venues', venueError);
    if (!venue) throw new BadRequestException(`Venue ${venueId} not found`);
    const { data: event, error: eventError } = await this.supabase.service
      .from('events')
      .select('organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (eventError) throw databaseFailed('the read of events', eventError);
    if (!event) throw new NotFoundException(`Event ${eventId} not found`);
    if (String((venue as Row)['organization_id']) !== String((event as Row)['organization_id'])) {
      throw new BadRequestException('Venue belongs to a different organization than the event');
    }
  }

  /**
   * Refuses an area that does not sit inside the venue the lice is being
   * placed in — including the case where there is no venue at all. An
   * area without a venue is a piste that claims to be in a room of a
   * building it is not in, and the display picker would group it under a
   * hall nobody set.
   */
  private async assertAreaBelongsToVenue(areaId: string, venueId: string | null): Promise<void> {
    if (!venueId) {
      throw new BadRequestException('An area can only be set on a lice that has a venue');
    }
    const { data: area, error: areaError } = await this.supabase.service
      .from('venue_areas')
      .select('venue_id')
      .eq('id', areaId)
      .maybeSingle();
    if (areaError) throw databaseFailed('the read of venue_areas', areaError);
    if (!area) throw new BadRequestException(`Area ${areaId} not found`);
    if (String((area as Row)['venue_id']) !== venueId) {
      throw new BadRequestException('Area belongs to a different venue than the lice');
    }
  }
}
