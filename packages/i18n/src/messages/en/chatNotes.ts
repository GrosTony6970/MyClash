import type { MessageTree } from '../../message-tree.js';

/**
 * The notes the organiser chat writes into a conversation, in the language of the screen that sent
 * the message (hard rule 6): the API words them, and every later reader of the conversation sees
 * them as written. No browser reads this namespace, so it is in no surface. A refusal by an AI
 * spending limit is said with `common.apiFailure.aiBudgetExceeded.*`, the words the other screens
 * use.
 */
export const chatNotes = {
  aiDisabled: 'AI features are currently disabled.',
  couldNotComplete: 'The assistant could not complete this request right now.',
  applied: 'Done — the proposed action was applied.',
  dismissed: 'The proposed action was dismissed.',
} as const satisfies MessageTree;
