import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ReadableTeamDraft } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's drafts of what is done to a team (slice S9; rulings 1076, 1080), in the organiser's language:
 * everything the yes does is in these lines.
 */
type Locale = 'en' | 'fr';
const MARKER = 'Removed profile 1a2b3c4d';

/** The sentence of the draft, then each of its lines. */
function lines(locale: Locale, action: ReadableTeamDraft): string[] {
  const html = renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DraftActionsView actions={[action]} />
    </I18nProvider>,
  );
  return html
    .replace(/<(li|ul)\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&#x27;', "'")
    .split('\n')
    .map((text) => text.trim())
    .filter(Boolean);
}
const FAULTY = /\[|undefined|null|\{/;

describe('the words of a delete of a team', () => {
  const DELETE: ReadableTeamDraft = {
    kind: 'delete_team',
    tournament: 'Team Open',
    team: 'Lyon A',
    out: 'withdrawn',
    members: [{ name: 'Marc Duval' }, { name: 'Jean Martin', club: 'Lyon AMHE' }],
    pools: ['Pool 2', null],
  };

  it('say who is on it and what it leaves', () => {
    expect(lines('en', DELETE)).toEqual([
      'Delete the team Lyon A of Team Open. This cannot be undone.',
      'Lyon A is out of the tournament: Withdrawn',
      'On the team: Marc Duval, Jean Martin (Lyon AMHE). They stay on the Event, on no team of this Tournament.',
      'It leaves: Pool 2, a Pool whose name cannot be shown',
    ]);
    const french = lines('fr', DELETE);
    expect(french[0]).toBe("Supprimer l'équipe Lyon A de Team Open. C'est définitif.");
    expect(french.join()).not.toMatch(FAULTY);
  });

  it('say that nobody is on it, and no Pool when it leaves none', () => {
    expect(lines('en', { ...DELETE, out: undefined as never, members: [], pools: [] })).toEqual([
      'Delete the team Lyon A of Team Open. This cannot be undone.',
      'Nobody is on this team.',
    ]);
  });

  it('say an erased person in French, and leave the team its name', () => {
    const erased = { ...DELETE, team: MARKER, members: [{ name: MARKER }] };
    const [sentence, , members] = lines('fr', erased);
    expect(sentence).toContain(MARKER);
    expect(members).toContain('Profil supprimé 1a2b3c4d');
  });
});
