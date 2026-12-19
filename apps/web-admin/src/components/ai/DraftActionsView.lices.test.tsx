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
    expect(html).toContain('a piste whose name cannot be shown');
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toBe(
      'Add pistes after the last one: Piste 4  (#c0392b), a piste whose name cannot be shown, Piste 5',
    );
  });

  it('words them in FR', () => {
    const text = lines('fr', ADD).replace(/<[^>]+>/g, '');
    expect(text).toBe(
      'Ajouter des pistes après la dernière : Piste 4  (#c0392b), une piste dont le nom ne peut pas être affiché, Piste 5',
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
      'Rename Piste 4 to Finals piste — a piste screen open on its old name stops showing it',
    );
    expect(lines('fr', rename)).toContain(
      'Renommer Piste 4 en Finals piste — un écran de piste ouvert sur son ancien nom ne',
    );
    expect(lines('en', [{ kind: 'rename_lice', after: 'Finals piste' }])).toContain(
      'Rename a piste whose name cannot be shown to Finals piste',
    );
    expect(lines('fr', [{ kind: 'rename_lice', after: 'Finals piste' }])).toContain(
      'Renommer une piste dont le nom ne peut pas être affiché en Finals piste',
    );
  });

  // A new name the API does not show is never worded as a piste ("to a piste whose name cannot be shown").
  it('says a rename whose new name cannot be shown, in EN and FR', () => {
    const hidden: ReadableDraftAction[] = [{ kind: 'rename_lice', before: 'Piste 4' }];
    expect(lines('en', hidden)).toContain('Rename Piste 4: its new name cannot be shown');
    expect(lines('fr', hidden)).toContain(
      'Renommer Piste 4 : son nouveau nom ne peut pas être affiché',
    );
  });

  it('says a delete with what it reaches, each count only when there is one, in EN and FR', () => {
    const del = (bouts: number, staffLogins: number): ReadableDraftAction[] => [
      { kind: 'delete_lice', name: 'Piste 3', bouts, staffLogins },
    ];
    const text = (locale: 'en' | 'fr', actions: ReadableDraftAction[]) =>
      lines(locale, actions)
        .replace(/<[^>]+>/g, '')
        .replace(/&#x27;/g, "'");
    expect(text('en', del(2, 1))).toBe(
      'Delete piste Piste 3 — 2 bouts lose their piste, 1 scoring login loses it, a piste screen ' +
        'open on it stops showing it',
    );
    expect(text('en', del(1, 3))).toBe(
      'Delete piste Piste 3 — 1 bout loses its piste, 3 scoring logins lose it, a piste screen ' +
        'open on it stops showing it',
    );
    expect(text('en', del(0, 0))).toBe(
      'Delete piste Piste 3 — a piste screen open on it stops showing it',
    );
    expect(text('fr', del(2, 1))).toBe(
      'Supprimer la piste Piste 3 — 2 combats perdent leur piste, 1 compte staff de saisie la ' +
        "perd, un écran de piste ouvert sur elle ne l'affiche plus",
    );
    // A name the API does not show has its own words, never "Delete piste a piste …".
    const unnamed: ReadableDraftAction[] = [{ kind: 'delete_lice', bouts: 0, staffLogins: 0 }];
    expect(text('en', unnamed)).toBe(
      'Delete a piste whose name cannot be shown — a piste screen open on it stops showing it',
    );
    expect(text('fr', unnamed)).toContain(
      'Supprimer une piste dont le nom ne peut pas être affiché — ',
    );
  });

  it('says a venue link with the pistes it copies, in order, or none, in EN and FR', () => {
    const link = (copies: Array<{ name?: string }>): ReadableDraftAction[] => [
      { kind: 'link_venue', venue: 'Gymnase Jean Moulin', copies },
    ];
    const three = link([{ name: 'Piste A' }, {}, { name: 'Piste C' }]);
    expect(lines('en', three)).toContain(
      'Use venue Gymnase Jean Moulin — copies its pistes Piste A, a piste whose name cannot be shown, Piste C',
    );
    expect(lines('fr', three)).toContain(
      'Utiliser le lieu Gymnase Jean Moulin — copie ses pistes Piste A, une piste dont le nom ne peut pas être affiché, Piste C',
    );
    expect(lines('en', link([]))).toContain('Use venue Gymnase Jean Moulin — copies no piste');
    expect(lines('fr', link([]))).toContain(
      'Utiliser le lieu Gymnase Jean Moulin — ne copie aucune piste',
    );
    // A venue name the API does not show has its own words, never "Use venue a venue …".
    const unnamed: ReadableDraftAction[] = [{ kind: 'link_venue', copies: [] }];
    expect(lines('en', unnamed)).toContain(
      'Use a venue whose name cannot be shown — copies no piste',
    );
    expect(lines('fr', unnamed)).toContain(
      'Utiliser un lieu dont le nom ne peut pas être affiché — ne copie aucune piste',
    );
  });
});
