/**
 * A new PIN ends the pad's insider reads too (ruling 1051).
 *
 * Marc gives Léa's scoring account a new PIN. Until now the tablet still signed in with the old one
 * was refused on every staff route, but it still read the Event as an insider: a draft or test
 * Event, a hidden bout. The insider check read the account's status only. Now it asks the staff
 * routes' own check (`staffSessionVerdict`), on the one row it reads: the account is active AND the
 * session's PIN claim is the stored `pin_changed_at`.
 */
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../testing/supabase-chain';
import { OrganizationsService } from '../../modules/organizations/organizations.service';
import { canReadEvent, type PublicReader } from './competition-visibility';

const EVENT = 'event-1';
const PIN = '2026-12-19T08:00:00.000Z';
const DRAFT = { id: EVENT, status: 'draft', organization_id: 'org-a', event_kind: 'standard' };

function build() {
  const db = mockSupabase({
    event_staff_accounts: {
      rows: [
        { id: 'lea', event_id: EVENT, status: 'active', pin_changed_at: PIN },
        { id: 'off', event_id: EVENT, status: 'disabled', pin_changed_at: PIN },
        // Read without its PIN (a select that lost the column): it matches no session.
        { id: 'bare', event_id: EVENT, status: 'active' },
      ],
    },
  });
  const supabase = { service: db.service };
  return { db, deps: { supabase, orgs: new OrganizationsService(supabase as never) } as never };
}

const pad = (staffId: string, pca?: string): PublicReader => ({
  userId: 'anonymous',
  staff: { staffId, eventId: EVENT, ...(pca === undefined ? {} : { pca }) },
});

describe('canReadEvent — a staff session and its PIN (ruling 1051)', () => {
  it('shows a draft Event to a session of the current PIN', async () => {
    expect(await canReadEvent(build().deps, DRAFT, pad('lea', PIN))).toBe(true);
  });

  it.each([
    ['a session of an older PIN', pad('lea', '2026-12-18T08:00:00.000Z')],
    ['a session with no PIN claim (a token from before the claim)', pad('lea')],
    ['a disabled account, even with its current PIN', pad('off', PIN)],
    ['a session with no PIN claim, on a row read without its PIN', pad('bare')],
  ])('hides it from %s', async (_, reader) => {
    expect(await canReadEvent(build().deps, DRAFT, reader)).toBe(false);
  });

  it('reads the status and the PIN of that one account, in one read', async () => {
    const { db, deps } = build();

    await canReadEvent(deps, DRAFT, pad('lea', PIN));

    expect(selectsFor(db.from, 'event_staff_accounts')).toEqual(['status, pin_changed_at']);
    expect(filtersFor(db.from, 'event_staff_accounts', 'eq')).toEqual([
      ['id', 'lea'],
      ['event_id', EVENT],
    ]);
  });
});
