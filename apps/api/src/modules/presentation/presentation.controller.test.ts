import 'reflect-metadata';
import { BadRequestException, NotFoundException, ParseUUIDPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase } from '../../common/testing/supabase-chain';
import { PUBLIC_LIVE_READ_THROTTLE } from '../../common/throttling/throttle-profiles';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { OrganizationsService } from '../organizations/organizations.service';
import { PresentationController, PressPresentationStepDto } from './presentation.controller';

/**
 * The door of the press (ruling 1822): who may score the bout, on an Event that is not over. And the door
 * of what the TVs say (1826): who may see the bout.
 */

const request = { request: 'of the pad' } as never;

function door(authorize: () => Promise<unknown> = async () => ({ staffAccountId: 'staff-1' })) {
  const press = vi.fn(async (..._args: unknown[]) => ({ presentationStep: 2 as const }));
  const authorizeMatchScoring = vi.fn((..._args: unknown[]) => authorize());
  const controller = new PresentationController(
    { press } as never,
    { authorizeMatchScoring } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { press, authorizeMatchScoring, controller };
}

describe('GET matches/:id/presentation', () => {
  const MEMBER = 'u-marie';
  const reader = (userId?: string) =>
    ({
      headers: {},
      cookies: {},
      identity: userId ? { kind: 'claimed', userId, email: null } : { kind: 'anonymous' },
      staffSession: null,
    }) as never;

  function publicDoor() {
    const bout = (id: string, status: string, event_kind = 'standard') => ({
      id,
      phases: {
        tournaments: {
          status,
          events: { id: 'ev-1', status: 'running', organization_id: 'org-1', event_kind },
        },
      },
    });
    const supabase = mockSupabase({
      matches: {
        rows: [
          bout('m-open', 'running'),
          bout('m-draft', 'draft'),
          bout('m-test', 'running', 'test'),
        ],
      },
      organization_members: {
        rows: [{ organization_id: 'org-1', user_id: MEMBER, role: 'read_only' }],
      },
    });
    const ofBout = vi.fn(async (_id: string) => ({ shown: false as const }));
    const controller = new PresentationController(
      {} as never,
      {} as never,
      { ofBout } as never,
      supabase as never,
      new OrganizationsService(supabase as never),
    );
    return { controller, ofBout, supabase };
  }

  it('answers a public bout with no login', async () => {
    const { controller, ofBout, supabase } = publicDoor();
    await expect(controller.presentation('m-open', reader())).resolves.toEqual({ shown: false });
    expect(ofBout.mock.calls).toEqual([['m-open']]);
    expect(filtersFor(supabase.from, 'matches', 'eq')).toEqual([['id', 'm-open']]);
  });

  it.each(['m-draft', 'm-test'])(
    'answers the hidden bout %s as an unknown one, and asks nothing of its Fighters',
    async (id) => {
      const { controller, ofBout } = publicDoor();
      const refusal = await controller.presentation(id, reader()).catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(NotFoundException);
      expect((refusal as Error).message).toBe('Match not found');
      expect(ofBout).not.toHaveBeenCalled();
    },
  );

  it('answers a hidden one to a member of its club', async () => {
    const { controller, ofBout } = publicDoor();
    await controller.presentation('m-draft', reader(MEMBER));
    expect(ofBout.mock.calls).toEqual([['m-draft']]);
  });

  it('takes its id through ParseUUIDPipe, on the limit of a hall’s shared address', () => {
    const args = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      PresentationController,
      'presentation',
    ) as Record<string, { pipes: unknown[] }>;
    expect(Object.values(args).some((arg) => arg.pipes.includes(ParseUUIDPipe))).toBe(true);
    const limit = Reflect.getMetadata(
      'THROTTLER:LIMITglobal',
      PresentationController.prototype.presentation,
    ) as unknown;
    expect(limit).toBe(PUBLIC_LIVE_READ_THROTTLE.global.limit);
  });
});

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
