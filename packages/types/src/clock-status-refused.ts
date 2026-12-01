/**
 * The `code` of the 400 a clock action sent at once answers when the clock cannot do it from where
 * it is. A press sent late is judged by its own rules (`clock_press_out_of_order`, a 409).
 */
export const CLOCK_STATUS_REFUSED_CODE = 'clock_status_refused';
