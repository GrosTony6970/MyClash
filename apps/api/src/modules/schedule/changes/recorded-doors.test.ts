/**
 * Every write route of the schedule and of the programme goes through the recorder of Undo, or is named
 * here with its reason (ruling 1860). A new route that changes the plan and is not recorded would make
 * Ctrl+Z undo the change before it.
 */
import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import type { ScheduleChangeKind } from '@myclash/types';
import { BLOCK_ON_COMPLETED_EVENT_KEY } from '../../../common/event-readonly/block-on-completed.decorator';
import { ProgrammeController } from '../../programme/programme.controller';
import { closedOnCompleted } from './change-summary';
import { ScheduleChangesController } from './schedule-changes.controller';
import { SchedulePlacementsController } from '../schedule-placements.controller';
import { ScheduleRunController } from '../schedule-run.controller';

const LEFT_OUT: Record<string, string> = {
  suggest: 'writes nothing: the planner saves what it answers',
  undoChange: 'moves a change from one button to the other: it is no new change',
  redoChange: 'the same',
  putConfig: "the numbers of the planner's sheet are typed in a form, not on the board",
};

const controllers = [
  ProgrammeController,
  ScheduleChangesController,
  SchedulePlacementsController,
  ScheduleRunController,
];
const writes = controllers.flatMap((controller) =>
  Object.getOwnPropertyNames(controller.prototype)
    .filter((name) => {
      const handler = controller.prototype[name as never] as object;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      return method !== undefined && method !== RequestMethod.GET;
    })
    .map((name) => ({ controller, name })),
);

/** The handler, called with a signed-in request: which calls reached the recorder, and the service. */
async function called({ controller, name }: (typeof writes)[number]) {
  const reached: string[] = [];
  const service = new Proxy({}, { get: (_, method) => async () => reached.push(String(method)) });
  const record = vi.fn(async (_change: unknown, door: () => Promise<unknown>) => door());
  const session = { getAuthUser: async (token: string) => ({ id: token }) };
  const made = new (controller as new (...args: unknown[]) => object)(service, session, { record });
  const req = { headers: { authorization: 'Bearer alice' }, cookies: {} };
  const handler = (made as Record<string, (...args: unknown[]) => Promise<unknown>>)[name]!;
  // The request is where each handler's own @Req() says; every other parameter is a word.
  const args = Array.from({ length: 6 }, (_, i) => `arg-${i}`) as unknown[];
  const params = Reflect.getMetadata('__routeArguments__', controller, name) as Record<
    string,
    { index: number }
  >;
  const REQUEST = '0';
  for (const [key, { index }] of Object.entries(params))
    if (key.split(':')[0] === REQUEST) args[index] = req;
  await handler.apply(made, args);
  return { record, reached };
}

describe('the write routes of the plan', () => {
  it('are the thirteen of these controllers, and the four left out', () => {
    expect(writes).toHaveLength(17);
    for (const name of Object.keys(LEFT_OUT))
      expect(
        writes.map((write) => write.name),
        name,
      ).toContain(name);
  });

  // Undo and Redo ask by the kind of the change (`closedOnCompleted`), so the two lists must agree.
  it('closed on a completed Event are the kinds that Undo and Redo close there', () => {
    const KIND: Record<string, ScheduleChangeKind> = {
      generate: 'generate',
      resetAll: 'reset',
      deleteBlock: 'delete_bar',
    };
    const closed = writes
      .filter(({ controller, name }) =>
        Reflect.getMetadata(BLOCK_ON_COMPLETED_EVENT_KEY, controller.prototype[name as never]),
      )
      .map(({ name }) => name)
      .filter((name) => !(name in LEFT_OUT));
    expect(closed.sort()).toEqual(Object.keys(KIND).sort());
    for (const kind of Object.values(KIND)) expect(closedOnCompleted(kind), kind).toBe(true);
  });

  it.each(writes.filter(({ name }) => !(name in LEFT_OUT)))(
    '$name runs inside the recorder, for its caller and its gesture',
    async (write) => {
      const { record, reached } = await called(write);
      expect(record).toHaveBeenCalledOnce();
      expect(record.mock.calls[0]![0]).toMatchObject({
        eventId: 'arg-0',
        userId: 'alice',
        kind: expect.any(String),
        gesture: expect.stringMatching(/^arg-/),
      });
      expect(reached).toHaveLength(1);
    },
  );
});
