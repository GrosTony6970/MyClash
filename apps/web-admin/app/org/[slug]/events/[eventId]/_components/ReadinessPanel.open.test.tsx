import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { ReadinessCheck, ReadinessReport } from '../readiness-copy';
import { ReadinessPanel } from './ReadinessPanel';

/** The panel is open until the Event is ready, and says the next step (UX U18, U19). */
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const row = (key: string, level: ReadinessCheck['level'], tournamentId: string | null = null) => ({
  key,
  level,
  tournamentId,
  values: { count: 0, missing: 1, total: 4, places: 2, unscheduled: 3 },
});
const html = (checks: ReadinessCheck[], eventStatus = 'draft') => {
  const report: ReadinessReport = {
    eventId: 'ev1',
    eventStatus,
    tournaments: [
      { id: 't1', name: 'Longsword' },
      { id: 't2', name: 'Rapier' },
    ],
    checks,
    worst: 'warn',
    counts: { ok: 0, warn: 0, critical: 0, info: 0 },
  };
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <ReadinessPanel report={report} error={null} slug="club" eventId="ev1" />
    </I18nProvider>,
  );
};

describe('ReadinessPanel', () => {
  it('is open while something is outstanding, with the next step first', () => {
    // The server sends the referees first; the draw comes before them in the work.
    const shown = html([row('poolReferees', 'warn', 't1'), row('phases_generated', 'warn', 't2')]);
    expect(shown).toContain('aria-expanded="true"');
    expect(shown).toContain('Next: Phases · Rapier');
    expect(shown).toMatch(/<a href="[^"]+">Go there<\/a>/);
  });

  it('folds by itself once nothing is outstanding, and names no step', () => {
    const shown = html([row('pools', 'ok', 't1')]);
    expect(shown).toContain('aria-expanded="false"');
    expect(shown).not.toContain('Next:');
  });

  it('asks nothing of an Event that is over', () => {
    const shown = html([row('poolReferees', 'warn', 't1')], 'completed');
    expect(shown).toContain('aria-expanded="false"');
    expect(shown).not.toContain('Next:');
  });
});
