import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { UpdateVenueLiceDto } from './dto/venues.dto';
import { VenuesService } from './venues.service';

/** A piste of a venue gets a new name (ruling 1879): nobody could change one once it was made. */
const build = (lices: unknown) => {
  const db = mockSupabase({
    venue_lices: lices,
    venues: { rows: [{ id: 'v-1', organization_id: 'org-1' }] },
  } as never);
  const assertOrgRole = vi.fn().mockResolvedValue(undefined);
  return { db, assertOrgRole, service: new VenuesService(db as never, { assertOrgRole } as never) };
};
const LICE = { id: 'vl-1', venue_id: 'v-1', name: 'Piste 1', venues: { organization_id: 'org-1' } };

describe('the new name of a venue piste', () => {
  it('is written on that piste alone, for an admin of the club', async () => {
    const { db, assertOrgRole, service } = build({ rows: [LICE, { ...LICE, id: 'vl-2' }] });
    await service.updateLice('vl-1', { name: 'North' }, 'u-1');
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'u-1', 'admin');
    const [write] = writesTo(db, 'venue_lices');
    expect(write!.row).toEqual({ name: 'North' });
    expect(filtersFor(db.from, 'venue_lices', 'eq')).toContainEqual(['id', 'vl-1']);
  });

  it('is refused in words when the venue has a piste of that name', async () => {
    const { service } = build([
      { data: LICE, error: null },
      { data: null, error: { code: '23505', message: 'x' } },
    ]);
    await expect(service.updateLice('vl-1', { name: 'Piste 2' }, 'u-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('is never blank', () => {
    const schema = UpdateVenueLiceDto.schema;
    expect(schema.safeParse({ name: '  ' }).success).toBe(false);
    expect(schema.parse({ name: ' North ' })).toEqual({ name: 'North' });
  });
});
