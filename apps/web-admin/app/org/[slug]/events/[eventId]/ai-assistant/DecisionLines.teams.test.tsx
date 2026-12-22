import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReportedTeamDraw } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DecisionLines } from './DecisionLines';

/**
 * What the page says once a draft of the teams is applied (slice S9, ruling 1078), in the organiser's
 * language. The report is stored nowhere: these lines are the one place that has it.
 */
type Locale = 'en' | 'fr';
const MARKER = 'Removed profile 1a2b3c4d';

/** The sentence, then each of its lines. */
function shown(locale: Locale, page: ReactNode): string[] {
  const html = renderToStaticMarkup(<I18nProvider locale={locale}>{page}</I18nProvider>);
  return html
    .replace(/<(li|ul)\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .split('\n')
    .map((text) => text.trim())
    .filter(Boolean);
}
const FAULTY = /\[|undefined|null|\{/;

describe('the report of the ratings read again', () => {
  const after = (locale: Locale, acceptedMoved: (string | null)[]) => {
    const report = { done: [], skipped: [], notSaved: [], ratings: { written: 12, acceptedMoved } };
    return shown(locale, <DecisionLines message={null} report={report} error={null} />);
  };

  it('says how many, and the accepted teams whose numbers changed', () => {
    expect(after('en', ['Lyon A', null])).toEqual([
      'Ratings read again: 12',
      'Accepted teams whose numbers moved: Lyon A, a team whose name cannot be shown.',
      'Look at the Teams page: a team may break a rule now.',
    ]);
    expect(after('en', [])).toHaveLength(2);
    expect(after('fr', ['Lyon A']).join()).not.toMatch(FAULTY);
  });
});

describe('the report of a Team draw, beside "Draft applied."', () => {
  const report = (teams: ReportedTeamDraw) => ({
    ...{ done: [], skipped: [], notSaved: [] },
    teams,
  });
  const after = (locale: Locale, teams: ReportedTeamDraw) =>
    shown(locale, <DecisionLines message={null} report={report(teams)} error={null} />);
  const women = { kind: 'women', status: 'breaks', numbers: { count: 0, min: 1 } } as const;
  const MADE: ReportedTeamDraw = {
    made: [
      {
        team: 'Équipe 1',
        seats: [
          { seat: 1, person: { name: 'Marc Duval' } },
          { seat: 2, person: { name: MARKER } },
        ],
        rules: [{ ...women, reason: null, people: [], accepted: null, words: 'x' }],
      },
    ],
    leftOut: [{ name: 'Zoé Lambert' }],
    ratingsNotRead: true,
  };

  it('says each team, the rules it does not meet, and who stayed out', () => {
    expect(after('en', MADE)).toEqual([
      'Teams drawn: 1',
      'Équipe 1: Marc Duval, Removed profile 1a2b3c4d',
      'Équipe 1: Women on the seats: 0; at least 1.',
      'Left out: Zoé Lambert.',
      'HEMA Ratings could not be read, so the drawn people have no rating taken. Press "Refresh ratings" later.',
    ]);
    const french = after('fr', MADE);
    expect(french[1]).toBe('Équipe 1 : Marc Duval, Profil supprimé 1a2b3c4d');
    expect(french.join()).not.toMatch(FAULTY);
  });

  it('that could not be read back says that the teams are drawn, and where they are', () => {
    const lost = { ...MADE, made: null, leftOut: [], ratingsNotRead: false };
    expect(after('en', lost)).toEqual([
      'The teams are drawn. They could not be read back just now: look at the Teams page.',
    ]);
    expect(after('fr', lost)[0]).toMatch(/^Les équipes sont tirées\./);
  });
});
