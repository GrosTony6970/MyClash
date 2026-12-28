import type { DeepString } from '../../message-tree.js';
import type { replay as enReplay } from '../en/replay.js';

// The late part of a finished bout's page alone loads these words (rulings 1950 to 1983), as the English file says.
// Locked to EN's exact shape: a missing or extra key is a tsc error here.
export const replay = {
  play: 'Lecture',
  pause: 'Pause',
  backToResult: 'Revenir au résultat',
  ended: 'Fin du replay : {red} {redScore}, {blue} {blueScore}',
  endedInRounds: 'Fin du replay : {red} {redScore}, {blue} {blueScore} en manches',
  endedInDuels: 'Fin du replay : {red} {redScore}, {blue} {blueScore} en duels',
  emptyRound: 'Cette manche ne compte aucun échange.',
  emptyDuel: 'Ce duel ne compte aucun échange.',
  sharePicture: 'Partager l’image',
  savePicture: 'Enregistrer l’image',
  pictureSaved: 'Image enregistrée',
  pictureNotSaved: 'Image non enregistrée',
  // No word depends on the person's gender: "Victoire", never "Vainqueur" nor "Menée".
  story: {
    comeback: 'Remontée\nde {from}\nà {to}',
    comebackInRounds: 'Remontée\nde {from} à {to}\nen manches',
    comebackInDuels: 'Remontée\nde {from} à {to}\nen duels',
    lastHit: 'Victoire sur\nla dernière\ntouche',
    leadChanges: '{count} changements\nde leader',
    aheadFromStart: 'En tête dès\nla première\ntouche',
  },
  // A no-break space before each colon: a line never starts with one.
  winner: 'Victoire\u00a0: {name}',
  draw: 'Match nul',
  inRounds: 'en manches',
  inDuels: 'en duels',
  duel: 'Duel {number}',
  roundScore: '{round}\u00a0: {score}',
} as const satisfies DeepString<typeof enReplay>;
