import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ReadableSavedTeam, ReadableTeamsDraft } from '@myclash/types';
import { createTranslator, getMessages } from '@myclash/i18n';
import { I18nProvider } from '@/i18n/I18nProvider';
import { applyFailureMessage } from '@/lib/discard-refusal';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's draft of teams (slice S9, ruling 1080.4), in the organiser's language: what changes, then the
 * whole team after it, each line with its team. These words are what Marie says yes to.
 */
type Locale = 'en' | 'fr';
const MARKER = 'Removed profile 1a2b3c4d';

function draft(locale: Locale, ...teams: ReadableSavedTeam[]): string[] {
  const action: ReadableTeamsDraft = {
    kind: 'save_teams',
    tournament: 'Team Open',
    rulesUnreadable: false,
    teams,
  };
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

const team = (over: Partial<ReadableSavedTeam> = {}): ReadableSavedTeam => ({
  team: 'Lyon A',
  isNew: false,
  joins: [],
  leaves: [],
  moves: [],
  after: {
    seats: [
      { seat: 1, weapon: 'Sabre', person: { name: 'Marc Duval' } },
      { seat: 2, person: null },
    ],
    reserves: [],
    captain: null,
  },
  rules: [],
  notFullyChecked: false,
  ratingsNotRead: false,
  inNoPool: false,
  mayMoveReferees: false,
  ...over,
});
const CHANGED = team({
  out: 'withdrawn',
  newName: 'Lyon Lions',
  size: { before: 3, after: 2 },
  color: { before: null, after: 'red' },
  seed: { before: 4, after: null },
  joins: [{ name: 'Jean Martin', club: 'Lyon AMHE', seat: 1 }],
  leaves: [{ name: 'Paul Petit', seat: null }],
  moves: [{ name: 'Anna Costa', from: null, to: 2 }],
  captain: { before: { name: 'Paul Petit' }, after: null },
  after: {
    seats: [{ seat: 1, person: { name: 'Jean Martin', club: 'Lyon AMHE' } }],
    reserves: [{ name: 'Hugo Blanc' }],
    captain: { name: 'Hugo Blanc' },
  },
  rules: [
    {
      kind: 'women',
      status: 'breaks',
      numbers: { count: 0, min: 1 },
      reason: null,
      people: [],
      accepted: 'now',
      words: 'x',
    },
  ],
  mayMoveReferees: true,
  notFullyChecked: true,
});

describe('the words of a draft of teams', () => {
  it('say each change, then the whole team after it, in English', () => {
    expect(draft('en', CHANGED)).toEqual([
      'Save these teams of Team Open, all or none:',
      'Lyon A is out of the tournament: Withdrawn',
      'Lyon A: its new name is Lyon Lions',
      'Lyon A: seats 3 → 2',
      'Lyon A: colour No colour → Red',
      'Lyon A: seed 4 → none',
      'Lyon A, who comes: Jean Martin (Lyon AMHE) (seat 1)',
      'Lyon A, who leaves: Paul Petit (in reserve)',
      'Lyon A: Anna Costa moves, in reserve → seat 2',
      'Lyon A: Captain Paul Petit → nobody',
      'Lyon A after this: seat 1: Jean Martin (Lyon AMHE)',
      'Lyon A after this, in reserve: Hugo Blanc',
      'Lyon A after this, Captain: Hugo Blanc',
      'Lyon A is accepted although: Women on the seats: 0; at least 1.',
      'Lyon A: if somebody who comes or changes seat was to referee at the time of a bout of this team, MyClash takes that duty away',
      'Lyon A: MyClash cannot check the whole team against the referees (an empty seat, or a member with no MyClash profile). This blocks nothing.',
    ]);
  });

  it('say them in French', () => {
    const lines = draft('fr', CHANGED);
    expect(lines[0]).toBe('Enregistrer ces équipes de Team Open, toutes ou aucune :');
    expect(lines).toContain('Lyon A, qui arrive : Jean Martin (Lyon AMHE) (place 1)');
    expect(lines).toContain(
      "Lyon A : si une personne qui arrive ou change de place devait arbitrer à l'heure d'un assaut de cette équipe, MyClash lui retire cet arbitrage",
    );
    expect(lines).toContain(
      'Lyon A est acceptée malgré ceci : Femmes sur les places : 0 ; au moins 1.',
    );
    expect(lines.join()).not.toMatch(/\[|seat|reserve|undefined/);
  });

  // Each empty seat of each team is a line's words: a key of the list would collide without the team.
  it('a new team says its size and its people once, and two teams share no line', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const lines = draft(
      'en',
      team({ isNew: true, team: 'Nice', joins: [{ name: 'Marc Duval', seat: 1 }], inNoPool: true }),
      team({ team: 'Metz' }),
    );
    expect(lines).toEqual([
      'Save these teams of Team Open, all or none:',
      'Nice: a new team, with this many seats: 2',
      'Nice after this: seat 1, Sabre: Marc Duval · seat 2: nobody',
      'Nice: the Pools or the bracket are drawn already, so this new team is in none of them until you place it',
      'Metz after this: seat 1, Sabre: Marc Duval · seat 2: nobody',
    ]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('tell a renamed team from the new one that takes its name', () => {
    const teams = [team({ newName: 'Lyon C' }), team({ isNew: true, team: 'LYON A' })];
    const called = (locale: Locale) =>
      draft(locale, ...teams)
        .slice(1)
        .map((line) => line.slice(0, line.indexOf(locale === 'fr' ? ' : ' : ': ')));
    expect(called('en')).toEqual([
      'Lyon A, now Lyon C',
      'Lyon A, now Lyon C after this',
      'LYON A, the new one',
      'LYON A, the new one after this',
    ]);
    expect(called('fr')).toEqual([
      'Lyon A, désormais Lyon C',
      'Lyon A, désormais Lyon C ensuite',
      'LYON A, la nouvelle',
      'LYON A, la nouvelle ensuite',
    ]);
  });

  it('say an erased person in French, and leave a team its name', () => {
    const person = { name: MARKER };
    const lines = draft(
      'fr',
      team({
        team: MARKER,
        leaves: [{ ...person, seat: 2 }],
        after: { seats: [{ seat: 1, person }], reserves: [person], captain: person },
      }),
    ).slice(1);
    for (const line of lines) {
      expect(line.startsWith(MARKER)).toBe(true);
      expect(line.slice(MARKER.length)).toContain('Profil supprimé 1a2b3c4d');
    }
    expect(lines).toHaveLength(4);
  });
});

describe('a draft of teams refused', () => {
  it.each([
    ['en', 'teams_changed_meanwhile', 'teamsChangedMeanwhile'],
    ['fr', 'teams_changed_meanwhile', 'teamsChangedMeanwhile'],
    ['en', 'teams_over', 'teamsOver'],
    ['fr', 'teams_over', 'teamsOver'],
    ['en', 'team_out_stopped', 'teamOutStopped'],
    ['fr', 'team_back_stopped', 'teamBackStopped'],
  ] as const)('says why in the reader’s language (%s, %s)', (locale, code, key) => {
    const messages = getMessages(locale);
    const failure = { ok: false, kind: 'http', status: 409, code, detail: 'API', details: null };
    expect(applyFailureMessage(failure as never, createTranslator(messages), 'x')).toBe(
      messages.organizer.aiAssistant[key],
    );
  });
});
