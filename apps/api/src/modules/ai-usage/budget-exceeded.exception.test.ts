import { BadRequestException, HttpException, type ArgumentsHost } from '@nestjs/common';
import { AI_BUDGET_EXCEEDED_CODE } from '@myclash/types/ai-budget-exceeded';
import { describe, expect, it, vi } from 'vitest';
import { ApiExceptionFilter } from '../../common/api-exception.filter';
import { aiBudgetRefusalOf, BudgetExceededException } from './budget-exceeded.exception';
import { SpendCapExceededException } from './spend-cap.exception';

/** What the browser receives for `exception`, through the API's one exception filter. */
function problemOf(exception: unknown): Record<string, unknown> {
  const send = vi.fn();
  const reply = { status: () => reply, header: () => reply, send };
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'POST', url: '/api/v1/x', headers: {} }),
      getResponse: () => reply,
    }),
  } as unknown as ArgumentsHost;
  new ApiExceptionFilter().catch(exception, host);
  return send.mock.calls[0]![0] as Record<string, unknown>;
}

describe('a refusal by an AI spending limit, found by its code', () => {
  it.each([
    [new BudgetExceededException('platform'), 'platform'],
    [new SpendCapExceededException(), 'event'],
  ])('is found, with its limit %#', (refusal, limit) => {
    expect(aiBudgetRefusalOf(refusal)).toMatchObject({ limit });
  });

  it.each([
    [new BadRequestException({ code: 'database_refused', limit: 'event' })],
    [new HttpException('ai_budget_exceeded', 402)],
    [new Error('ai_budget_exceeded')],
    [null],
  ])('is nothing else %#', (failure) => {
    expect(aiBudgetRefusalOf(failure)).toBeNull();
  });
});

/**
 * One code for every AI spending refusal, and the limit in `details.limit` (rulings 1172, 1173):
 * every screen says which limit refused, in its reader's language. No amount, no id.
 */
describe('an AI spending refusal on the wire', () => {
  it.each([
    [new BudgetExceededException('organization-key'), 'key'],
    [new BudgetExceededException('fighter-key'), 'key'],
    [new BudgetExceededException('platform-key'), 'key'],
    [new BudgetExceededException('organization'), 'organization'],
    [new BudgetExceededException('platform'), 'platform'],
    [new SpendCapExceededException(), 'event'],
  ])('carries the code and the limit %#', (exception, limit) => {
    expect(problemOf(exception)).toMatchObject({
      status: 402,
      code: AI_BUDGET_EXCEEDED_CODE,
      details: { limit },
    });
  });
});
