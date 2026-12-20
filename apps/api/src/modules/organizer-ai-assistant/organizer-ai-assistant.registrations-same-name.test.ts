import { BadRequestException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EVENT_CHANGED } from './event-actions';
import { mockCreateRegistration, resetHarness, service } from './organizer-ai-assistant.harness';
import {
  ACTION,
  ANA,
  entry,
  LEA,
  person,
  ROSTER,
  tables,
  TOM,
  yesTo,
} from './organizer-ai-assistant.registrations.fixtures';
import { EVENT, seededWith } from './organizer-ai-assistant.row-drafts.fixtures';

/**
 * Two people called Jean Martin in one `register` draft (slice S6, ruling 1061): the draft, its skips
 * and its report show each with their club, one of them with none, and Apply compares the club shown.
 */
const TWO_OF_A_NAME = {
  ...ACTION,
  entrants: [
    { personId: LEA, name: 'Jean Martin', club: 'Lyon AMHE' },
    { personId: TOM, name: 'Jean Martin', club: null },
    { personId: ANA, name: 'Ana Costa' },
  ],
  skipped: [{ name: 'Jean Martin', club: 'Salle Test', reason: 'waitlist' }],
};
const twoOfAName = (club: object | null = { name: 'Lyon AMHE' }) => ({
  rows: [
    { ...person(LEA, 'Jean', 'Martin'), clubs: club },
    person(TOM, 'Jean', 'Martin'),
    person(ANA, 'Ana', 'Costa'),
  ],
});
const changed = { code: 'event_changed', message: EVENT_CHANGED };

beforeEach(() => {
  resetHarness();
  mockCreateRegistration.mockReset().mockResolvedValue({ id: 'r-new', mintedIdentity: null });
});
afterEach(() => vi.restoreAllMocks());

it('words the club of whoever shares their name, and a seed that is taken', async () => {
  seededWith(tables(), []);
  const [jean, ...others] = TWO_OF_A_NAME.entrants;
  const entrants = [{ ...jean, seed: 4, seedTaken: true }, ...others];
  const action = { ...TWO_OF_A_NAME, entrants };
  const draft = await service().createDraftFromAction(EVENT, 'user-1', [action], {
    source: 'mcp',
  });
  expect(draft.status).toBe('ready');
  expect(draft.readable).toMatchObject([
    {
      entrants: [
        { name: 'Jean Martin', club: 'Lyon AMHE', seed: 4, seedTaken: true },
        { name: 'Jean Martin', club: null },
        { name: 'Ana Costa' },
      ],
      skipped: [{ name: 'Jean Martin', club: 'Salle Test', reason: 'waitlist' }],
    },
  ]);
});

it.each([
  ['a club of another name', { name: 'Salle Test' }],
  ['no club', null],
  ['a club whose name cannot be shown', { name: 'club@example.com' }],
])('refuses when somebody whose club was shown has %s now', async (_what, club) => {
  const { db, apply } = yesTo(TWO_OF_A_NAME, { persons: twoOfAName(club) });
  await expect(apply()).rejects.toMatchObject({ response: changed });
  expect(db.writes).toEqual([]);
  expect(mockCreateRegistration).not.toHaveBeenCalled();
});

it('refuses when somebody shown with no club has one now, shown or not', async () => {
  const [jean, other, ana] = twoOfAName().rows;
  for (const name of ['Salle Test', 'club@example.com']) {
    const rows = [jean!, { ...other!, clubs: { name } }, ana!];
    const { apply } = yesTo(TWO_OF_A_NAME, { persons: { rows } });
    await expect(apply()).rejects.toMatchObject({ response: changed });
  }
});

// The words said no club of hers, so a new one changes nothing she said yes to.
it('takes somebody whose club was not shown, whatever it is now', async () => {
  const [lea, ...others] = ROSTER;
  const { apply } = yesTo(ACTION, {
    persons: { rows: [{ ...lea!, clubs: { name: 'X' } }, ...others] },
  });
  expect((await apply()).report?.done).toHaveLength(3);
});

it('names whoever shares their name with their club, wherever the report lists them', async () => {
  const { apply } = yesTo(TWO_OF_A_NAME, {
    persons: twoOfAName(),
    registrations: { rows: [entry(1, TOM, 'withdrawn')] },
  });
  mockCreateRegistration.mockResolvedValueOnce({ id: 'r-1', mintedIdentity: 'unmatchable' });
  mockCreateRegistration.mockRejectedValueOnce(new BadRequestException('x'));
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

  expect((await apply()).report).toEqual({
    done: [{ name: 'Jean Martin', club: 'Lyon AMHE' }],
    skipped: [{ name: 'Jean Martin', club: null, reason: 'withdrawn' }],
    notSaved: ['Ana Costa'],
    unmatchable: [{ name: 'Jean Martin', club: 'Lyon AMHE' }],
  });
});
