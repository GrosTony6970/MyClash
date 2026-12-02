/**
 * The pad's gear line names every member of a team side (rulings 1113, 1136), and marks the one on
 * the piste (ruling 1185).
 *
 * Lyon Blades fight Paris Rapiers in longsword. Lyon names Anna on Slot 1 (passed), Bea on Slot 2
 * (not checked) and Chloe as its Reserve (failed); Paris names nobody yet. Before this, each team
 * showed one chip, "Lyon Blades · Not checked", which read like a team check nobody did.
 *
 * web-staff has no React test setup: the chips are drawn on the server renderer, with the words
 * stood in (a key, then its values).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import type { OnPiste } from '@myclash/types/lineups';
import type { MatchGearSide, TeamGearMember } from '@myclash/types/match-gear';
import { describe, expect, it, vi } from 'vitest';
import { lineupRow } from '../hooks/who-starts.fixtures';
import { GearSideChips, onPisteOfSides } from './GearSideChips';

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

const drawn = (name: string, side: MatchGearSide, onPiste: OnPiste | null = null) =>
  renderToStaticMarkup(createElement(GearSideChips, { name, side, onPiste }));
/** Each chip's text, in the order the pad shows them; a mark's words are left out. */
const chips = (html: string) =>
  [
    ...html.matchAll(
      /<span class="rounded-full[^"]*">((?:<span[^>]*>[^<]*<\/span>)*[^<]*)<\/span>/g,
    ),
  ].map((m) => m[1]!.replace(/<span[^>]*>[^<]*<\/span>/g, ''));
/** The chips that carry the "on the piste" mark: its words for a screen reader. */
const marked = (html: string) =>
  [
    ...html.matchAll(
      /<span class="rounded-full[^"]*"><span aria-hidden="true">▸ <\/span><span class="sr-only">pad\.gear\.onPiste <\/span>([^<]*)<\/span>/g,
    ),
  ].map((m) => m[1]);
const on = (position: number, teamSlotId: string | null): OnPiste => ({
  position,
  teamSlotId,
  name: null,
  removed: false,
});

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

describe('the two on the piste (ruling 1185)', () => {
  it('marks the member on the piste, and her alone', () => {
    const html = drawn('Lyon Blades', LYON, on(1, 'slot-Anna Petit'));

    expect(marked(html)).toEqual(['Anna Petit · scoring.gear.resultPass']);
    expect(html).toMatch(/ring-2 ring-strong"><span aria-hidden="true">▸ <\/span>/);
    expect(html.match(/ring-2/g)).toHaveLength(1);
  });

  it('keeps every member listed, in her own colour', () => {
    const html = drawn('Lyon Blades', LYON, on(1, 'slot-Anna Petit'));

    expect(chips(html)).toEqual([
      'Anna Petit · scoring.gear.resultPass',
      'Bea Roux · scoring.gear.notChecked',
      'scoring.gear.reserveName(Chloe Martin) · scoring.gear.resultFail',
    ]);
    expect(html).toMatch(/text-success ring-2 ring-strong">/);
  });

  it('marks a Reserve on as number 2', () => {
    const html = drawn('Lyon Blades', LYON, on(2, 'slot-Chloe Martin'));

    expect(marked(html)).toEqual([
      'scoring.gear.reserveName(Chloe Martin) · scoring.gear.resultFail',
    ]);
  });

  // Bea holds Slot 2: an empty seat 2 on the piste (no row) still marks nobody, never by number.
  it('an empty seat on the piste marks nobody', () => {
    const html = drawn('Lyon Blades', LYON, on(2, null));

    expect(marked(html)).toEqual([]);
    expect(html).not.toContain('pad.gear.onPiste');
  });

  it('a member with no row id (an API older than 2a) is never marked', () => {
    // The pad may outlive its API by a deploy: such a member has no `teamSlotId`.
    const older = {
      kind: 'team',
      members: [{ name: 'Anna Petit', position: 1, reserve: false, ...unchecked }],
    } as unknown as MatchGearSide;

    expect(drawn('Lyon Blades', older, null)).not.toContain('pad.gear.onPiste');
    expect(drawn('Lyon Blades', older, on(1, null))).not.toContain('pad.gear.onPiste');
  });

  it('says the mark in English and in French', () => {
    expect(createTranslator(messages.en)('pad.gear.onPiste')).toBe('On the piste:');
    expect(createTranslator(messages.fr)('pad.gear.onPiste')).toBe('En piste :');
  });
});

describe('who is on, for the gear line', () => {
  const rows = [
    lineupRow(),
    lineupRow({ id: 'lu-2', turn: 2, position: 2, teamSlotId: 'slot-chloe', name: 'Chloé' }),
    lineupRow({ id: 'lu-3', teamId: 'team-paris', teamSlotId: 'slot-marc', name: 'Marc' }),
  ];

  it('comes from the bout’s line-up rows, side by side', () => {
    const both = onPisteOfSides({ redTeamId: 'team-lyon', blueTeamId: 'team-paris' }, rows);

    expect(both.red?.teamSlotId).toBe('slot-chloe');
    expect(both.blue?.teamSlotId).toBe('slot-marc');
  });

  it('is nobody for a Fighter’s side, and for a team with no line-up', () => {
    expect(onPisteOfSides({ redTeamId: null, blueTeamId: 'team-nice' }, rows)).toEqual({
      red: null,
      blue: null,
    });
  });

  // The header's own test draws each side's mark (`match-header.test.ts`).
  it('the screen hands the header the one line-up read, never a read of its own', () => {
    const view = readFileSync(join(__dirname, 'MatchView.tsx'), 'utf8');

    expect(view).toContain('onPiste={onPisteOfSides(match, scoring.lineups)}');
  });
});
