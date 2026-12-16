import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * The assistant drafts "Swiss Open" on the card "Swiss, then single elimination" (S3): the draft
 * Marie confirms says so, in her language. A draft with no card says nothing of a format.
 */
const create = (format?: 'swiss-single'): ReadableDraftAction[] => [
  { kind: 'create_tournament', name: 'Swiss Open', ...(format ? { format } : {}) },
];

const lines = (locale: 'en' | 'fr', actions: ReadableDraftAction[]) =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={actions} />
    </I18nProvider>,
  );

describe('DraftActionsView, the format card of a Tournament to create', () => {
  it('names the card, in EN and FR', () => {
    expect(lines('en', create('swiss-single'))).toContain('format: Swiss, then single elimination');
    expect(lines('fr', create('swiss-single'))).toContain(
      'format : Système suisse, puis élimination simple',
    );
  });

  it('says nothing of a format when the draft names none', () => {
    expect(lines('en', create())).not.toContain('format:');
  });
});
