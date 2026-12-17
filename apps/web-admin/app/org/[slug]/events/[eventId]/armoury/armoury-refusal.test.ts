import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, en, fr } from '@myclash/i18n';
import { armouryCallRefusal } from './armoury-refusal';

/**
 * Every refusal of the Armoury routes in the reader's language (spec "An Armoury call"): the API
 * answers `{ code, message }`, so the code arrives at the top level, at any status.
 */
const tEn = createTranslator(en);
const tFr = createTranslator(fr);

const refused = (code: string, status = 409): ApiFailure => ({
  kind: 'http',
  status,
  detail: 'The English line of the API.',
  code,
  details: null,
  validationErrors: null,
});

const SENTENCES: [code: string, en: string, fr: string][] = [
  ['armoury_call_not_found', 'This call no longer exists.', "Cet appel n'existe plus."],
  ['armoury_off', 'This tournament has no Armoury now.', "Ce tournoi n'a plus d'armurerie."],
  [
    'armoury_call_moved',
    'The call has moved: it shows as it stands now.',
    "L'appel a changé : il s'affiche tel qu'il est maintenant.",
  ],
  [
    'armoury_match_elsewhere',
    'A bout is not one of this tournament.',
    "Un combat n'est pas de ce tournoi.",
  ],
  [
    'armoury_side_unknown',
    'A bout has a side with no team yet.',
    'Un combat a un côté encore sans équipe.',
  ],
  [
    'armoury_match_started',
    'A bout has started: take it out of the call.',
    "Un combat a commencé : retirez-le de l'appel.",
  ],
  [
    'armoury_team_twice',
    'One team is in two bouts of the call. Keep one of them.',
    "Une équipe est dans deux combats de l'appel. Gardez-en un.",
  ],
  [
    'armoury_match_has_weapons',
    'A bout is in another call already.',
    'Un combat est déjà dans un autre appel.',
  ],
  [
    'armoury_match_left_call',
    'A bout is no longer in this call.',
    "Un combat n'est plus dans cet appel.",
  ],
  [
    'armoury_seat_not_in_match',
    'This team is not a side of the bout.',
    "Cette équipe n'est pas un côté du combat.",
  ],
  [
    'armoury_seat_above_size',
    'This number is not one of the team.',
    "Ce numéro n'est pas dans l'équipe.",
  ],
  ['armoury_face', 'A face is outside the dice.', 'Une face est hors du dé.'],
  [
    'armoury_fix_unknown_roll',
    'This Fighter has no initiative roll with that number.',
    "Ce combattant n'a pas de jet d'initiative de ce numéro.",
  ],
  [
    'armoury_weapon_unknown',
    'This weapon is not in the Armoury.',
    "Cette arme n'est pas dans l'armurerie.",
  ],
  [
    'armoury_exchange_needs_two',
    'Both Fighters need a weapon to exchange.',
    'Les deux combattants doivent avoir une arme pour échanger.',
  ],
  [
    'armoury_faces_spent',
    'The dice gave no weapon: roll again.',
    "Le dé n'a donné aucune arme : relancez.",
  ],
  ['armoury_kind', 'This roll does not exist.', "Ce jet n'existe pas."],
  [
    'armoury_seat_count',
    'This roll does not take these Fighters.',
    'Ce jet ne prend pas ces combattants.',
  ],
  [
    'armoury_rack_empty',
    'The rack is empty: this Fighter gets no weapon.',
    "Le râtelier est vide : ce combattant n'a pas d'arme.",
  ],
];

describe('armouryCallRefusal', () => {
  it.each(SENTENCES)('%s: its sentence in EN and FR', (code, inEn, inFr) => {
    expect(armouryCallRefusal(refused(code), tEn, 'fallback')).toBe(inEn);
    expect(armouryCallRefusal(refused(code), tFr, 'fallback')).toBe(inFr);
  });

  it('the call gone answers 404: the same sentence', () => {
    expect(armouryCallRefusal(refused('armoury_call_not_found', 404), tEn, 'x')).toBe(
      'This call no longer exists.',
    );
  });

  it('a code it does not know: the API’s own line (failureMessage), never a key', () => {
    expect(armouryCallRefusal(refused('something_else', 400), tEn, 'fallback')).toBe(
      'The English line of the API.',
    );
  });

  it('an aborted request: null', () => {
    expect(armouryCallRefusal({ kind: 'aborted' }, tEn, 'fallback')).toBeNull();
  });
});
