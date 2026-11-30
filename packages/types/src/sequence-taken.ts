/**
 * The `code` of the 400 the API answers when a pad's hit, card or protest meets a sheet entry that
 * already holds its number: a 23505 on the table's `UNIQUE(match_id, sequence)` (ruling 1148, the
 * plan's call 6). It stays a 400 on purpose: the pad's cure reads the bout's sheet again and sends
 * the entry once more under a fresh number (`apps/web-staff/src/offline/sync.ts`,
 * `answerBadRequest`); a second 400 holds it in Review, where this code names the reason.
 *
 * A hit reaches it only after the server's own tries: the race read of its id and three appends at
 * the bout's next free number (`MatchesService.createExchange`).
 */
export const SEQUENCE_TAKEN_CODE = 'sequence_taken';
