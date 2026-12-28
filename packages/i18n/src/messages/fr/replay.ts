import type { DeepString } from '../../message-tree.js';
import type { replay as enReplay } from '../en/replay.js';

// Locked to EN's exact shape: a missing or extra key is a tsc error here.
export const replay = {
  play: 'Lecture',
  pause: 'Pause',
  backToResult: 'Revenir au résultat',
  ended: 'Fin de la relecture : {red} {redScore}, {blue} {blueScore}',
  endedInRounds: 'Fin de la relecture : {red} {redScore}, {blue} {blueScore} en manches',
  endedInDuels: 'Fin de la relecture : {red} {redScore}, {blue} {blueScore} en duels',
  emptyRound: 'Cette manche ne compte aucun échange.',
  emptyDuel: 'Ce duel ne compte aucun échange.',
} as const satisfies DeepString<typeof enReplay>;
