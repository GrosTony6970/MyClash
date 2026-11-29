/**
 * The `code` of the 400 the API answers when the file store refused a file for what the file is:
 * too large for its bucket, a type the bucket does not take, or a name a file already has. The
 * answer carries a fixed sentence, never the store's own text (`storageFailed`,
 * `apps/api/src/common/storage-answer.ts`). Any other failure of the store (no answer, our key,
 * the bucket's policy, the store's own trouble) is a scrubbed 500 instead, and carries no code of
 * its own.
 *
 * `failureMessage` (`packages/api-client/src/failure-message.ts`) compares the literal and says it
 * in the reader's language; a test there pins the literal to this constant.
 */
export const STORAGE_REFUSED_CODE = 'storage_refused';
