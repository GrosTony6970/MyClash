import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's Tournament status drafts (slice S5, ruling 1058): Marie asked Claude to publish the
 * Longsword Open, then to put the Sabre Open back to draft. The history says where each shows, in
 * her language, from what the draft stored.
 */
const lines = (locale: 'en' | 'fr', action: ReadableDraftAction) =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={[action]} />
    </I18nProvider>,
  );

const publish = (eventPublic: boolean, tournament?: string): ReadableDraftAction => ({
  kind: 'set_tournament_status',
  ...(tournament === undefined ? {} : { tournament }),
  status: 'published',
  eventPublic,
});

describe("DraftActionsView, Claude's Tournament status drafts", () => {
  it('says a publish shows the Tournament on the public page, or once the Event is published', () => {
    expect(lines('en', publish(true, 'Longsword Open'))).toContain(
      'Publish Longsword Open: it shows on the Event&#x27;s public page',
    );
    expect(lines('en', publish(false, 'Longsword Open'))).toContain(
      'Publish Longsword Open: it shows on the Event&#x27;s public page once the Event is published',
    );
  });

  it('says a return to draft takes it off the public page', () => {
    const unpublish: ReadableDraftAction = {
      kind: 'set_tournament_status',
      tournament: 'Sabre Open',
      status: 'draft',
      eventPublic: true,
    };
    expect(lines('en', unpublish)).toContain(
      'Put Sabre Open back to draft: it leaves the public page',
    );
    expect(lines('fr', unpublish)).toContain(
      'Remettre Sabre Open en brouillon : il quitte la page publique',
    );
  });

  it('says them in French', () => {
    expect(lines('fr', publish(true, 'Longsword Open'))).toContain(
      'Publier Longsword Open : il apparaît sur la page publique de l&#x27;événement',
    );
    expect(lines('fr', publish(false, 'Longsword Open'))).toContain(
      'une fois l&#x27;événement publié',
    );
  });

  it('says a name the API does not show as hidden, never blank', () => {
    expect(lines('en', publish(true))).toContain('Publish a Tournament whose name cannot be shown');
    expect(lines('fr', publish(true))).toContain(
      'Publier un tournoi dont le nom ne peut pas être affiché',
    );
  });
});
