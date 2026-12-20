import { expect, it } from 'vitest';
import { draftReportOf } from './draft-report';

const REPORT = { done: ['Léa Martin'], skipped: [], notSaved: ['Tom Roux'] };

/** Ruling 1061.6: a people draft's Apply reports; what another kind's owner answers is not read. */
it.each(['add_people', 'register', 'unregister'])("answers a %s action's report", (kind) => {
  expect(draftReportOf([{ kind, result: REPORT }])).toEqual(REPORT);
});

it('answers none for another kind, whose result can hold ids', () => {
  expect(draftReportOf([{ kind: 'create_lices', result: [{ id: 'lice-1' }] }])).toBeUndefined();
  expect(draftReportOf([])).toBeUndefined();
});
