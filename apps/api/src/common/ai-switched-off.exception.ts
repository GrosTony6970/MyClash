import { ServiceUnavailableException } from '@nestjs/common';

/** The code of the 503 below, kept by the exception filter so that the answer is not reported. */
export const AI_SWITCHED_OFF_CODE = 'ai_switched_off';

/**
 * An organisation switched its own AI, or its own chatbot, off: an expected answer, not a fault
 * (the reasoning of ruling 340), so it is never reported. The message is scrubbed like every other
 * 5xx message; a screen says its own words.
 */
export class AiSwitchedOffException extends ServiceUnavailableException {}
