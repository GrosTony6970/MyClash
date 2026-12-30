// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { MatchLiveView } from './match-live-view';
import { mapMatchRow, type ExchangeRow, type MatchSummary } from './match-row';

/**
 * A corrected hit keeps its place on the bout's page (ruling 1970), in the list, on the line and on the
 * time axis. The server writes a correction as a new row: the last sequence, the time of the correction, no clock.
 */
const wire = vi.hoisted(() => ({
  /** The channel's handlers of the hits, by event. */
  hits: {} as Record<string, (payload: unknown) => void>,
}));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: (_kind: string, spec: { event: string; table: string }, on: (payload: unknown) => void) => {
      if (spec.table === 'exchanges') wire.hits[spec.event] = on;
      return channel;
    },
    subscribe: () => channel,
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({
  getPublicApiUrl: () => 'https://api.test',
}));

const SUMMARY: MatchSummary = {
  roundCode: 'LSW-P1-M1',
  matchLabel: 'L1-P1-M01',
  redName: 'Léa Fontaine',
  blueName: 'Marc Petit',
  redClub: null,
  blueClub: null,
  eventTimezone: 'Europe/Paris',
  referees: [],
  bestOf: 1,
  phaseType: 'pool',
  matchFormat: null,
  scoringConfig: null,
  redColour: null,
  blueColour: null,
  redLogoUrl: null,
  blueLogoUrl: null,
};

/** A hit as the table holds it, which is also what the live channel brings. */
const hit = (sequence: number, over: object = {}) => ({
  id: `x-${sequence}`,
  match_id: 'm-1',
  sequence,
  type: 'clean' as const,
  first_striker_color: 'red' as 'red' | 'blue',
  afterblow_value: null,
  first_strike_target: null as string | null,
  afterblow_target: null as string | null,
  no_exchange_reason: null,
  red_score_delta: 1,
  blue_score_delta: 0,
  clock_time_ms: null as number | null,
  round_number: 1,
  occurred_at: `2026-12-26T10:0${sequence}:00+00:00`,
  voided: false,
  corrected_exchange_id: null as string | null,
  ...over,
});
const byMarc = { first_striker_color: 'blue' as const, red_score_delta: 0, blue_score_delta: 1 };
/** As `GET /matches/:id/exchanges` sends it. */
const sent = (raw: ReturnType<typeof hit>): ExchangeRow => ({
  ...raw,
  occurredAt: raw.occurred_at,
  clockTimeMs: raw.clock_time_ms,
  scoringSide: raw.first_striker_color,
  scoreDelta: raw.first_striker_color === 'red' ? raw.red_score_delta : raw.blue_score_delta,
  defenderDelta: null,
});

const FIRST = hit(1, { clock_time_ms: 12_000 });
const THEN = [
  hit(2, { clock_time_ms: 40_000, ...byMarc }),
  hit(3, { clock_time_ms: 70_000, ...byMarc }),
];
const VOIDED = { ...FIRST, voided: true };
const twoPoints = { red_score_delta: 2 };
const CORRECTION = hit(4, { ...twoPoints, corrected_exchange_id: 'x-1' });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const open = (status: 'running' | 'completed', hits: ReturnType<typeof hit>[]) =>
  act(async () =>
    root.render(
      <I18nProvider locale="en">
        <MatchLiveView
          matchId="m-1"
          eventSlug="open-des-deux-rives"
          initialMatch={mapMatchRow({
            id: 'm-1',
            status,
            red_score: 2,
            blue_score: 2,
            red_registration_id: 'reg-lea',
            blue_registration_id: 'reg-marc',
          })}
          initialScorers={null}
          initialSummary={SUMMARY}
          initialExchanges={hits.map(sent)}
          initialCorrections={[]}
          initialPenalties={[]}
          initialProtests={[]}
          initialLineups={[]}
          initialHeadToHead={null}
          backHref="/e/open-des-deux-rives/home"
          backLabelKey="publicApp.tournament.backToEventHome"
          sharePath="/e/open-des-deux-rives/match/m-1"
        />
      </I18nProvider>,
    ),
  );

const rows = () => [...host.querySelectorAll('li[data-event-number]')];
/** The list, the newest first: the number, the clock, the name, the kind, the points. */
const list = () =>
  rows().map((row) => [...row.children].flatMap(({ textContent }) => textContent || []).join(' '));
/** What the line says of the hit with this number: the sentence under it, once the hit is pointed at. */
const lineAt = async (number: number) => {
  const row = rows().find((one) => one.getAttribute('data-event-number') === String(number))!;
  await act(async () => row.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
  return host.querySelector('[aria-live="polite"]')?.textContent;
};

const everyHitInItsPlace = async () => {
  expect
    .soft(list())
    .toEqual([
      '#3 01:10 Marc Petit Clean hit +1',
      '#2 00:40 Marc Petit Clean hit +1',
      '#1 00:12 Léa Fontaine Clean hit +2',
    ]);
  expect.soft(await lineAt(1)).toBe('#1 · 00:12 · Léa Fontaine 2 – Marc Petit 0');
  expect.soft(await lineAt(2)).toBe('#2 · 00:40 · Léa Fontaine 2 – Marc Petit 1');
  expect.soft(await lineAt(3)).toBe('#3 · 01:10 · Léa Fontaine 2 – Marc Petit 2');
  expect.soft(host.querySelector('svg[role="img"]')?.textContent).toContain('Match time');
};

describe('a hit of the first minute that was corrected', () => {
  it('twice after the end keeps its number and its clock, in the list and on the line', async () => {
    const between = { ...CORRECTION, voided: true };
    const last = hit(5, { ...twoPoints, corrected_exchange_id: 'x-4' });
    await open('completed', [VOIDED, ...THEN, between, last]);
    await everyHitInItsPlace();
    expect(host.textContent).toContain('2 voided exchanges');
  });

  it('a hit the channel brings says its target, as a read one does (ruling 2051)', async () => {
    await open('running', [{ ...FIRST, first_strike_target: 'Head' }]);
    const second = hit(2, { clock_time_ms: 40_000, first_strike_target: 'Torso', ...byMarc });
    const live = { new: { ...second, occurred_at: second.occurred_at.replace('T', ' ') } };
    await act(async () => wire.hits['INSERT']!(live));
    expect(list()).toEqual(['#2 00:40 Marc Petit Torso +1', '#1 00:12 Léa Fontaine Head +1']);
  });

  it('during the bout goes to its place at once: the channel brings the void, then the new hit', async () => {
    await open('running', [FIRST, ...THEN]);
    // The channel sends a time as Postgres writes it.
    const live = (raw: ReturnType<typeof hit>) => ({
      new: { ...raw, occurred_at: raw.occurred_at.replace('T', ' ') },
    });
    await act(async () => wire.hits['UPDATE']!(live(VOIDED)));
    expect(list()).toHaveLength(2);
    await act(async () => wire.hits['INSERT']!(live(CORRECTION)));
    await everyHitInItsPlace();
  });
});
