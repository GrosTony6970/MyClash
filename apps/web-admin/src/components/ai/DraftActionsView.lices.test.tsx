import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's piste drafts (slice S4): Marie asked Claude for Piste 4 in red and Piste 5. The history
 * shows the draft in her language, each piste by name, its colour as a swatch with its hex beside
 * it, never the colour alone.
 */
const lines = (locale: 'en' | 'fr', actions: ReadableDraftAction[]) =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={actions} />
    </I18nProvider>,
  );

const ADD: ReadableDraftAction[] = [
  {
    kind: 'create_lices',
    pistes: [
      { name: 'Piste 4', color: '#c0392b' },
      { color: null },
      { name: 'Piste 5', color: null },
    ],
  },
];

describe("DraftActionsView, Claude's piste drafts", () => {
  it('names each new piste in order, a colour as a swatch and its hex, in EN', () => {
    const html = lines('en', ADD);
    expect(html).toContain('Add pistes after the last one:');
    expect(html).toContain('style="background-color:#c0392b"');
    expect(html).toContain('(#c0392b)');
    expect(html).toContain('a piste with no name');
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toBe(
      'Add pistes after the last one: Piste 4  (#c0392b), a piste with no name, Piste 5',
    );
  });

  it('words them in FR', () => {
    const text = lines('fr', ADD).replace(/<[^>]+>/g, '');
    expect(text).toBe(
      'Ajouter des pistes après la dernière : Piste 4  (#c0392b), une piste sans nom, Piste 5',
    );
  });

  it('draws no swatch for a piste with no colour', () => {
    const html = lines('en', [
      { kind: 'create_lices', pistes: [{ name: 'Piste 5', color: null }] },
    ]);
    expect(html).not.toContain('background-color');
  });

  // m1: the public piste screen finds its piste by the name in its address.
  it('says a rename from the names the draft stored, and the piste screen it ends, in EN and FR', () => {
    const rename: ReadableDraftAction[] = [
      { kind: 'rename_lice', before: 'Piste 4', after: 'Finals piste' },
    ];
    expect(lines('en', rename)).toContain(
      'Rename piste Piste 4 to Finals piste — a piste screen open on Piste 4 stops showing it',
    );
    expect(lines('fr', rename)).toContain(
      'Renommer la piste Piste 4 en Finals piste — un écran de piste ouvert sur Piste 4 ne',
    );
    expect(lines('en', [{ kind: 'rename_lice', after: 'Finals piste' }])).toContain(
      'Rename piste a piste with no name to Finals piste',
    );
  });
});
