/**
 * The `code` of the 400 the API answers when the database refused a request's data (rulings 1145,
 * 1147): a value it cannot take, a constraint the row breaks, a database function's refusal, or a
 * `.single()` read that found no row. The answer carries a fixed sentence, never the database's
 * own text (`apps/api/src/common/database-failed.ts`). A database fault (a lost connection, a
 * timeout, our own SQL) is a scrubbed 500 instead, and carries no code of its own.
 *
 * `failureMessage` (`packages/api-client/src/failure-message.ts`) compares the literal and says it
 * in the reader's language, so a change of the value is a change there too.
 */
export const DATABASE_REFUSED_CODE = 'database_refused';
