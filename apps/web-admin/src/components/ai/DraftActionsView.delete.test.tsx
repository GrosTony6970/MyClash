import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's Tournament delete drafts (slice S5, ruling 1059.6): Marie asked Claude to delete the
 * Sabre Open. The history says what goes with it, in her language, from what the draft counted.
 */
const lines = (locale: 'en' | 'fr', action: ReadableDraftAction) =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={[action]} />
    </I18nProvider>,
  );

const remove = (
  registrations: number,
  teams: number,
  bouts: number,
  tournament: string | null = 'Sabre Open',
): ReadableDraftAction => ({
  kind: 'delete_tournament',
  ...(tournament === null ? {} : { tournament }),
  registrations,
  teams,
  bouts,
});

describe("DraftActionsView, Claude's Tournament delete drafts", () => {
  it('says each count that goes with the Tournament', () => {
    const words = lines('en', remove(24, 2, 60));
    expect(words).toContain('Delete Sabre Open');
    expect(words).toContain('24 registrations are deleted with it');
    expect(words).toContain('2 teams are deleted with it');
    expect(words).toContain('60 bouts are deleted with it');
  });

  it('says one of each in the singular', () => {
    const words = lines('en', remove(1, 1, 1));
    expect(words).toContain('1 registration is deleted with it');
    expect(words).toContain('1 team is deleted with it');
    expect(words).toContain('1 bout is deleted with it');
  });

  it('leaves out what the Tournament does not have', () => {
    const words = lines('en', remove(0, 0, 0));
    expect(words).toContain('Delete Sabre Open');
    expect(words).not.toContain('deleted with it');
  });

  it('says them in French', () => {
    const words = lines('fr', remove(24, 1, 60));
    expect(words).toContain('Supprimer Sabre Open');
    expect(words).toContain('24 inscriptions sont supprimées avec lui');
    expect(words).toContain('1 équipe est supprimée avec lui');
    expect(words).toContain('60 combats sont supprimés avec lui');
  });

  it('says a name the API does not show as hidden, never blank', () => {
    expect(lines('en', remove(0, 0, 0, null))).toContain(
      'Delete a Tournament whose name cannot be shown',
    );
  });
});
