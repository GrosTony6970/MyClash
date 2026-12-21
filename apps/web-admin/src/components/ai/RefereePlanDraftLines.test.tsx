import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftReport, ReadableDraftAction, ReadableLockDraft } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DecisionLines } from '../../../app/org/[slug]/events/[eventId]/ai-assistant/DecisionLines';
import { DraftActionsView } from './DraftActionsView';

/**
 * Claude's drafts of the lock of the referees (slice S8, ruling 1063.8), in the organiser's language: these
 * words are what Marie says yes to before anybody is told. The plan of auto-assign is
 * `RefereeDraftLines.test.tsx`'s.
 */
type Locale = 'en' | 'fr';
function linesOf(locale: Locale, node: ReactNode): string[] {
  const html = renderToStaticMarkup(<I18nProvider locale={locale}>{node}</I18nProvider>);
  return html
    .replace(/<(li|ul|div)\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&#x27;', "'")
    .split('\n')
    .map((text) => text.trim())
    .filter(Boolean);
}
const draft = (locale: Locale, action: ReadableDraftAction) =>
  linesOf(locale, <DraftActionsView actions={[action]} />);

const LOCK: ReadableLockDraft = {
  kind: 'lock_referee_plan',
  duties: 6,
  referees: 1,
  told: [{ name: 'Jean Martin', club: 'Lyon AMHE' }, { name: 'Paul Petit' }],
  notTold: [
    { name: 'Marc Roux', why: 'nothing_to_come' },
    { name: 'Anna Costa', why: 'no_account' },
    { name: 'Léo Blanc', why: 'not_public' },
  ],
  dutiesNotPublic: 2,
  emptyPlaces: 3,
  impossible: [
    {
      name: 'Paul Petit',
      unit: 'Longsword Open · Pool 3',
      role: 'Déclarant',
      started: true,
      reasons: [
        { code: 'fights_overlap', label: 'Sabre Open · Pool 1', words: 'as Claude reads it' },
        { code: 'outside_availability', label: '', words: 'as Claude reads it' },
      ],
    },
  ],
};
const QUIET: ReadableLockDraft = {
  ...LOCK,
  duties: 1,
  told: [],
  notTold: [],
  dutiesNotPublic: 0,
  emptyPlaces: 0,
  impossible: [],
};

describe('the words of a lock of the referees', () => {
  it('in EN: what is sent although it breaks a rule comes first', () => {
    expect(draft('en', LOCK)).toEqual([
      'Lock 6 assignments of 1 referee, and send each referee theirs:',
      'Sent anyway: Paul Petit, Déclarant in Longsword Open · Pool 3: fights at the same time (Sabre Open · Pool 1); outside their declared availability. Some of its bouts have started.',
      'Who gets the lock message: Jean Martin (Lyon AMHE), Paul Petit',
      'No message, because they have no account: Anna Costa',
      'No message yet, because their Tournament is not public: Léo Blanc',
      'No message, because all their bouts have started: Marc Roux',
      '2 assignments are in a Tournament that is not public: their referees are told when it is published',
      'Somebody told before, whose assignments did not change, gets no second lock message',
      'Anybody whose bouts moved by 15 minutes or more since they were last told also gets a message with the new time, named here or not',
      '3 places still have nobody',
    ]);
  });

  it('in FR', () => {
    expect(draft('fr', LOCK)).toEqual([
      'Verrouiller 6 affectations de 1 arbitre, et envoyer à chaque arbitre les siennes :',
      'Envoyé quand même : Paul Petit, Déclarant dans Longsword Open · Pool 3 : combat au même moment (Sabre Open · Pool 1); hors de ses disponibilités déclarées. Certains de ses assauts ont commencé.',
      'Qui reçoit le message de verrouillage : Jean Martin (Lyon AMHE), Paul Petit',
      'Pas de message, faute de compte : Anna Costa',
      'Pas encore de message, car leur tournoi n’est pas public : Léo Blanc',
      'Pas de message, car tous leurs assauts ont commencé : Marc Roux',
      '2 affectations sont dans un tournoi qui n’est pas public : leurs arbitres sont prévenus à la publication',
      'Une personne déjà prévenue, dont les affectations n’ont pas changé, ne reçoit pas de second message de verrouillage',
      'Toute personne dont les assauts ont bougé de 15 minutes ou plus depuis ce qu’on lui a dit reçoit aussi un message avec le nouvel horaire, qu’elle soit nommée ici ou non',
      '3 postes n’ont encore personne',
    ]);
  });

  it('says that nobody gets the lock message, and nothing of what there is none of', () => {
    expect(draft('en', QUIET)).toEqual([
      'Lock 1 assignment of 1 referee, and send each referee theirs:',
      'Nobody gets the lock message',
      'Somebody told before, whose assignments did not change, gets no second lock message',
      'Anybody whose bouts moved by 15 minutes or more since they were last told also gets a message with the new time, named here or not',
    ]);
  });
});

it('the words of an unlock, EN and FR', () => {
  const unlock = { kind: 'unlock_referee_plan', duties: 6, referees: 5 } as const;
  expect(draft('en', unlock)).toEqual([
    'Unlock 6 assignments of 5 referees, so that they can change:',
    'Nobody gets a message',
    'No alert of an assignment rings until the next lock',
  ]);
  expect(draft('fr', unlock)).toEqual([
    'Déverrouiller 6 affectations de 5 arbitres, pour pouvoir les changer :',
    'Personne ne reçoit de message',
    'Aucune alerte d’arbitrage ne sonne avant le prochain verrouillage',
  ]);
});

describe('the report of an applied lock', () => {
  const report = (locale: Locale, notTold: number) => {
    const did: DraftReport = { done: [], skipped: [], notSaved: [], lock: { notTold } };
    return linesOf(
      locale,
      <DecisionLines message={null} report={did} type="referee_lock" error={null} />,
    );
  };

  it('says that they are locked, and how many messages did not go out', () => {
    expect(report('en', 0)).toEqual(['The referees are locked.']);
    expect(report('en', 2)).toEqual([
      'The referees are locked.',
      'The messages of 2 assignments could not be sent. Unlock the referees and lock them again to send them.',
    ]);
    expect(report('fr', 1)).toEqual([
      'Les arbitres sont verrouillés.',
      'Le message de 1 affectation n’a pas pu être envoyé. Déverrouillez les arbitres puis verrouillez-les à nouveau pour l’envoyer.',
    ]);
  });
});
