import type { DeepString } from '../../message-tree.js';
import type { chatNotes as enChatNotes } from '../en/chatNotes.js';

// Locked to EN's exact shape: a missing or extra key is a tsc error here.
export const chatNotes = {
  aiDisabled: "Les fonctions d'IA sont désactivées pour le moment.",
  couldNotComplete: "L'assistant n'a pas pu traiter cette demande pour le moment.",
  applied: "C'est fait : l'action proposée a été appliquée.",
  dismissed: "L'action proposée a été écartée.",
} as const satisfies DeepString<typeof enChatNotes>;
