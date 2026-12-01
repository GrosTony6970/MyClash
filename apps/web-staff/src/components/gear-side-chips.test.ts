/**
 * The pad's gear line names every member of a team side (rulings 1113, 1136).
 *
 * Lyon Blades fight Paris Rapiers in longsword. Lyon names Anna on Slot 1 (passed), Bea on Slot 2
 * (not checked) and Chloe as its Reserve (failed); Paris names nobody yet. Before this, each team
 * showed one chip, "Lyon Blades · Not checked", which read like a team check nobody did.
 *
 * web-staff has no React test setup: the chips are drawn on the server renderer, with the words
 * stood in (a key, then its values).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MatchGearSide, TeamGearMember } from '@myclash/types/match-gear';
import { describe, expect, it, vi } from 'vitest';
import { GearSideChips } from './GearSideChips';

vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}(${Object.values(values).join(',')})` : key,
  }),
}));

const unchecked = { result: null, reason: null, checkedAt: null };
const member = (over: Pick<TeamGearMember, 'name' | 'position'> & Partial<TeamGearMember>) => ({
  teamSlotId: `slot-${over.name}`,
  reserve: false,
  ...unchecked,
  ...over,
});
const LYON: MatchGearSide = {
  kind: 'team',
  members: [
    member({ name: 'Anna Petit', position: 1, result: 'pass' }),
    member({ name: 'Bea Roux', position: 2 }),
    member({ name: 'Chloe Martin', position: null, reserve: true, result: 'fail' }),
  ],
};

const drawn = (name: string, side: MatchGearSide) =>
  renderToStaticMarkup(createElement(GearSideChips, { name, side }));
/** Each chip's text, in the order the pad shows them. */
const chips = (html: string) =>
  [...html.matchAll(/<span class="rounded-full[^"]*">([^<]*)<\/span>/g)].map((m) => m[1]);

describe('GearSideChips', () => {
  it('names each member of Lyon, Slot then Reserve, the Reserve marked', () => {
    expect(chips(drawn('Lyon Blades', LYON))).toEqual([
      'Anna Petit · scoring.gear.resultPass',
      'Bea Roux · scoring.gear.notChecked',
      'scoring.gear.reserveName(Chloe Martin) · scoring.gear.resultFail',
    ]);
  });

  it('paints each member with her own result', () => {
    const html = drawn('Lyon Blades', LYON);

    expect(html).toMatch(/text-success">Anna Petit/);
    expect(html).toMatch(/text-muted">Bea Roux/);
    expect(html).toMatch(/text-danger">scoring.gear.reserveName\(Chloe Martin\)/);
  });

  it('shows Paris, which names nobody yet, as one muted chip', () => {
    const html = drawn('Paris Rapiers', { kind: 'team', members: [] });

    expect(chips(html)).toEqual(['scoring.gear.noNamesYet(Paris Rapiers)']);
    expect(html).toMatch(/text-muted">/);
  });

  it('shows nothing for a team whose roster the server could not read', () => {
    expect(drawn('Lyon Blades', { kind: 'team', members: null })).toBe('');
  });

  it("keeps a Fighter's side as one chip with her side's name", () => {
    expect(
      chips(drawn('Julie Bonnet', { kind: 'individual', ...unchecked, result: 'pass' })),
    ).toEqual(['Julie Bonnet · scoring.gear.resultPass']);
  });

  it('reads a side with no kind, from an API older than team sides, as a Fighter’s', () => {
    // The pad may outlive its API by a deploy: such a side has no `kind` and no `members`.
    const older = { ...unchecked, result: 'pass' } as unknown as MatchGearSide;
    expect(chips(drawn('Julie Bonnet', older))).toEqual(['Julie Bonnet · scoring.gear.resultPass']);
  });
});
