/**
 * A fighter profile somebody picked, or edits, is not live any more: it was erased, merged into another
 * one or deleted since the page was opened, or no profile has this id. Nothing was written.
 *
 * The `code` of the 409 a pick answers and of the 404 a super admin's edit answers, and the reason of a
 * row of the roster import that asks for such a profile (operator ruling 1272).
 */
export const PROFILE_NOT_LIVE_CODE = 'profile_not_live';
