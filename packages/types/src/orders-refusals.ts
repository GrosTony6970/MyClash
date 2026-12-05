/**
 * The `code`s of the refusals of a team Match's declared orders (`POST matches/:id/orders`, 0301).
 * The pad says each in its own words, and holds the pair in Review.
 */

/** 409: the bout already holds a pair, and this one does not name it as the pair it replaces. */
export const ORDERS_ALREADY_DECLARED_CODE = 'orders_already_declared';

/** 409: "Enter again" after the bout started; the pair it names stays. */
export const ORDERS_BOUT_STARTED_CODE = 'orders_bout_started';

/** 400: the bout has not two teams, or a team sent is not one of them. */
export const ORDERS_NOT_A_SIDE_CODE = 'orders_not_a_side';

/** 400: a team's Order is not each of its numbers once, by its own members. */
export const ORDERS_INCOMPLETE_CODE = 'orders_incomplete';
