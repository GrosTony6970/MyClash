import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FORMAT,
  withCard,
  type FormatCardId,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { I18nProvider } from '@/i18n/I18nProvider';
import { FormatDiagram } from './FormatDiagram';

/**
 * The drawing of a format (S3, decision 16): fixed pieces per stage, joined by arrows, made from the
 * format itself, so no drawing can disagree with the format it shows. It names itself to a screen
 * reader in the organiser's language. A diagram that explains a choice is information, not
 * ornament (DESIGN.md).
 */
const card = (id: FormatCardId) => withCard(DEFAULT_FORMAT, id);

function drawn(format: TournamentFormat, locale: 'en' | 'fr' = 'en') {
  const html = renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <FormatDiagram format={format} />
    </I18nProvider>,
  );
  const box = document.createElement('div');
  box.innerHTML = html;
  const svg = box.querySelector('svg')!;
  return {
    html,
    svg,
    pieces: [...svg.querySelectorAll('[data-piece]')].map((g) => g.getAttribute('data-piece')),
  };
}

describe('FormatDiagram', () => {
  it.each([
    ['pools-single', ['pools', 'arrow', 'single']],
    ['pools-double', ['pools', 'arrow', 'double']],
    ['pools-only', ['pools']],
    ['swiss-single', ['swiss', 'arrow', 'single']],
    ['bracket-only', ['single']],
    ['two-rounds-single', ['pools', 'arrow', 'pools', 'arrow', 'single']],
  ] as Array<[FormatCardId, string[]]>)('draws %s as %j', (id, pieces) => {
    expect(drawn(card(id)).pieces).toEqual(pieces);
  });

  it('draws a round with levels as two stacked levels, and Pools then Swiss as both', () => {
    const levels: TournamentFormat = {
      ...card('two-rounds-single'),
      cuts: [{ goOn: 8, by: 'overall', tiers: { lower: null, back: { way: 'places' } } }],
    };
    expect(drawn(levels).pieces).toEqual(['pools', 'arrow', 'levels', 'arrow', 'single']);
    expect(drawn({ ...DEFAULT_FORMAT, start: 'pools-swiss', ending: 'none' }).pieces).toEqual([
      'pools',
      'arrow',
      'swiss',
    ]);
  });

  it('draws the bronze bout of every single elimination, dashed', () => {
    const bronze = drawn(card('pools-single')).svg.querySelector('[data-part="bronze"]');
    expect(bronze?.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(drawn(card('pools-double')).svg.querySelector('[data-part="bronze"]')).toBeNull();
  });

  it('holds no raw colour: theme tokens through currentColor only', () => {
    for (const { id } of [{ id: 'pools-double' }, { id: 'swiss-single' }] as const) {
      const { html } = drawn(card(id));
      expect(html).not.toMatch(/(fill|stroke)="(#|rgb)/);
      expect(html).toMatch(/stroke="currentColor"/);
    }
  });

  it('names itself in the organiser language, a Custom mix by its parts', () => {
    expect(drawn(card('pools-single')).svg.getAttribute('aria-label')).toBe(
      'Pools, then single elimination',
    );
    expect(drawn(card('swiss-single'), 'fr').svg.getAttribute('aria-label')).toBe(
      'Système suisse, puis élimination simple',
    );
    const three = {
      ...card('two-rounds-single'),
      poolRounds: 3 as const,
      ending: 'double_elim' as const,
    };
    three.cuts = [three.cuts[0]!, three.cuts[0]!];
    expect(drawn(three).svg.getAttribute('aria-label')).toBe(
      '3 pool rounds, then double elimination',
    );
    expect(drawn(card('pools-only')).svg.getAttribute('role')).toBe('img');
  });

  // The review of S3 (nit): a Custom mix with no bracket was "Swiss, then no bracket".
  it.each([
    ['en', 'swiss', 'Swiss'],
    ['en', 'pools-swiss', 'Pools, then Swiss'],
    ['fr', 'pools-swiss', 'Poules, puis système suisse'],
  ] as const)(
    'a Custom mix with no bracket is named by its start (%s, %s)',
    (locale, start, name) => {
      const mix = { ...card('pools-only'), start };
      expect(drawn(mix, locale).svg.getAttribute('aria-label')).toBe(name);
    },
  );
});
