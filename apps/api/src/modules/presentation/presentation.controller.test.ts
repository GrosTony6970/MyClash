import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { PresentationController, PressPresentationStepDto } from './presentation.controller';

/** The door of the press (ruling 1822): who may score the bout, on an Event that is not over. */

const request = { request: 'of the pad' } as never;

function door(authorize: () => Promise<unknown> = async () => ({ staffAccountId: 'staff-1' })) {
  const press = vi.fn(async (..._args: unknown[]) => ({ presentationStep: 2 as const }));
  const authorizeMatchScoring = vi.fn((..._args: unknown[]) => authorize());
  const controller = new PresentationController(
    { press } as never,
    { authorizeMatchScoring } as never,
  );
  return { press, authorizeMatchScoring, controller };
}

describe('POST matches/:id/presentation-step', () => {
  it('asks who may score the bout, with no leave for an Event that is over', async () => {
    const t = door();

    await expect(t.controller.pressStep('m-1', { step: 2 }, request)).resolves.toEqual({
      presentationStep: 2,
    });

    // Two arguments: a third would open an over Event to the handler (`WhenEventOver`).
    expect(t.authorizeMatchScoring.mock.calls).toEqual([[request, 'm-1']]);
    expect(t.press.mock.calls).toEqual([['m-1', 2]]);
  });

  it('hands "Stop" on as it is', async () => {
    const t = door();
    await t.controller.pressStep('m-1', { step: null }, request);
    expect(t.press.mock.calls).toEqual([['m-1', null]]);
  });

  it('lets the door’s refusal out as it is, and presses nothing', async () => {
    const refusal = new Error('no');
    const t = door(() => Promise.reject(refusal));

    await expect(t.controller.pressStep('m-1', { step: 1 }, request)).rejects.toBe(refusal);
    expect(t.press).not.toHaveBeenCalled();
  });
});

describe('the body of the press', () => {
  const pipe = new ZodOrClassValidationPipe();
  const read = async (body: unknown) =>
    pipe.transform(body, { type: 'body', metatype: PressPresentationStepDto });

  it.each([1, 2, 3, 4, null])('takes the step %j', async (step) => {
    await expect(read({ step })).resolves.toEqual({ step });
  });

  it.each<[string, unknown]>([
    ['another key', { step: 1, matchId: 'm-2' }],
    ['no step', {}],
    ['a step 0', { step: 0 }],
    ['a step 5', { step: 5 }],
    ['a half step', { step: 1.5 }],
    ['a step in words', { step: '1' }],
  ])('refuses %s: a 400', async (_name, body) => {
    await expect(read(body)).rejects.toBeInstanceOf(BadRequestException);
  });
});
