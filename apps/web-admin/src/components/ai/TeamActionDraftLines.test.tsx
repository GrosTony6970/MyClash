import type { ReactNode } from 'react';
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
const lines = (locale: Locale, action: ReadableTeamDraft) =>
  shown(locale, <DraftActionsView actions={[action]} />);
const FAULTY = /\[|undefined|null|\{/;

describe('the words of a Team draw', () => {
  const RANDOM: Extract<ReadableTeamDraft, { kind: 'draw_teams' }> = {
    kind: 'draw_teams',
    tournament: 'Team Open',
    ...{ order: 'random', language: 'fr', size: 2, teams: 1, leftOut: 1, rules: true },
    people: [
      { name: 'Marc Duval', referee: true },
      { name: 'Nils Faure', referee: false },
      { name: 'Zoé Lambert', referee: null },
    ],
  };

  it('at random: how many, of what size, who, and that who is with whom comes after', () => {
    expect(lines('en', RANDOM)).toEqual([
      'Draw teams of Team Open at random. People: 3 → teams of 2: 1.',
      'Drawn: Marc Duval, Nils Faure, Zoé Lambert',
      'On the referee list, and drawn too: Marc Duval',
      'No MyClash profile, so MyClash cannot tell whether they referee: Zoé Lambert',
      'Who is with whom is drawn when you apply it.',
      'Left out: 1, drawn at random when you apply it.',
      'This Tournament has team rules. A drawn team that breaks one is made all the same, and marked.',
      'The teams are named in French, "Équipe" and a number.',
    ]);
    expect(lines('fr', RANDOM).join()).not.toMatch(FAULTY);
  });

  it('by rating: the teams, who stays out, and how many have no rating', () => {
    const [marc, nils, zoe] = RANDOM.people.map(({ name }) => ({ name: name! }));
    const byRating = { unrated: 1, teams: [[marc!, nils!]], leftOut: [zoe!] };
    const draw = { ...RANDOM, order: 'byRating' as const, rules: false, byRating };
    const said = lines('en', draw);
    expect(said[0]).toBe('Draw teams of Team Open by rating. People: 3 → teams of 2: 1.');
    expect(said.slice(4)).toEqual([
      'Team 1 of the draw: Marc Duval, Nils Faure',
      'Left out, the last of the order: Zoé Lambert',
      'With no rating: 1. They are dealt last, by name.',
      'The teams are named in French, "Équipe" and a number.',
    ]);
    expect(lines('fr', { ...draw, language: 'en' }).join()).not.toMatch(FAULTY);
  });
});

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
