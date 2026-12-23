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

describe('the words of a team taken out or brought back', () => {
  const OUT: Extract<ReadableTeamDraft, { kind: 'set_team_out' }> = {
    kind: 'set_team_out',
    ...{ tournament: 'Team Open', team: 'Lyon B', from: null, to: 'disqualified' },
    out: { forfeits: 4, bracketLeft: 1 },
    ends: 'bracket',
    fillsAgain: false,
  };

  it('out: the word as it is, what it forfeits, what stays, and what the last forfeit ends', () => {
    expect(lines('en', OUT)).toEqual([
      'Take Lyon B out of Team Open, shown as: Disqualified',
      'Pool bouts not fought yet, forfeited at once, in every round drawn so far: 4',
      'Bracket bouts that are not over: 1. They stay: forfeit them on the bracket page if needed.',
      'The team stays on the Teams page, marked, and frees its place.',
      'The Pools that the bracket waits for are then over, so MyClash fills the bracket.',
      'The duties of the referees stay as they are, except that whoever comes into a bracket bout loses any duty they have at that time.',
    ]);
    const french = lines('fr', { ...OUT, to: 'withdrawn' });
    expect(french[0]).toBe('Sortir Lyon B de Team Open, avec la mention : Retirée');
    expect(french.at(-1)).toBe(
      "Les affectations des arbitres restent comme elles sont, sauf qu'une personne qui entre dans un combat du tableau perd l'arbitrage qu'elle aurait à l'heure de ce combat.",
    );
    expect(french.join()).not.toMatch(FAULTY);
  });

  it('a bracket that holds teams already: it is filled again, and a team can lose its seat', () => {
    const again = { ...OUT, fillsAgain: true };
    expect(lines('en', again)[4]).toBe(
      'The Pools that the bracket waits for are then over, so MyClash fills the bracket AGAIN: a team can take a seat in it, and another can lose its seat.',
    );
    expect(lines('fr', again)[4]).toBe(
      'Les poules que le tableau attend sont alors terminées, donc MyClash remplit le tableau DE NOUVEAU : une équipe peut y prendre une place, et une autre perdre la sienne.',
    );
    expect(lines('en', again)).toHaveLength(lines('en', OUT).length);
  });

  it('out, at the end of round 1 of 2: that pool round is over, and never "the Pools"', () => {
    const round = { ...OUT, ends: 'round' as const };
    expect(lines('en', round).slice(4)).toEqual([
      'That forfeit is the last bout of a pool round: that pool round is then over.',
      'The duties of the referees stay as they are.',
    ]);
    expect(lines('fr', round)[4]).toBe(
      "Ce forfait est le dernier combat d'un tour de poules : ce tour de poules est alors terminé.",
    );
  });

  it.each(['pools', 'round', 'tournament', null] as const)(
    'out, ending %s: one line more, or none',
    (ends) => {
      for (const locale of ['en', 'fr'] as const) {
        const said = lines(locale, { ...OUT, out: { forfeits: 0, bracketLeft: 0 }, ends });
        expect(said).toHaveLength(ends ? 5 : 4);
        expect(said.join()).not.toMatch(FAULTY);
      }
    },
  );

  it('back: each count that is not 0, the bracket that stays, and its place', () => {
    const { out: _, ...about } = OUT;
    const back = {
      ...{ broughtBack: 4, putNothingBack: 1, forfeitedAgain: 2 },
      bracketStays: 'withoutTeam' as const,
      place: { teamsIn: 8, cap: 12 },
    };
    const draft = { ...about, from: 'withdrawn' as const, to: null, back, ends: null };
    expect(lines('en', draft)).toEqual([
      'Bring Lyon B back into Team Open. It is out: Withdrawn',
      'Forfeits taken back: 4',
      'Bouts forfeited again at once, because their other team is out too: 2',
      'Forfeits taken back whose bout stays as it is (it runs, was fought again, or a reserve has the place): 1',
      'The bracket is filled, and stays as it is: the team is not put in it.',
      'It takes a place again. Teams in: 8, at most 12.',
      'The duties of the referees stay as they are.',
    ]);
    const seated = { ...draft, back: { ...back, bracketStays: 'withTeam' as const } };
    expect(lines('en', seated)[4]).toBe('The bracket stays as it is: the team still has its seat.');
    expect(lines('fr', seated)[4]).toBe(
      "Le tableau reste comme il est : l'équipe y garde sa place.",
    );
    const none = {
      ...{ broughtBack: 0, putNothingBack: 0, forfeitedAgain: 0, bracketStays: null },
      place: null,
    };
    expect(lines('en', { ...draft, back: none }).slice(1)).toEqual([
      'It has no forfeit to take back.',
      'The duties of the referees stay as they are.',
    ]);
    expect(lines('fr', draft).join()).not.toMatch(FAULTY);
  });
});

it('the words of the ratings read again: how many people, what is replaced, and no rating', () => {
  const draft = { kind: 'refresh_team_ratings', tournament: 'Team Open', members: 12 } as const;
  expect(lines('en', draft)).toEqual([
    'Read the ratings of the teams of Team Open again from HEMA Ratings. People: 12',
    'Each rating taken when somebody came onto their team is replaced by the one of today.',
    'Every team is then judged on the new ratings: one may break a rule, also a team accepted with a rating missing.',
  ]);
  expect(lines('fr', draft).join()).not.toMatch(FAULTY);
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
