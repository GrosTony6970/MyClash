import { describe, expect, it } from 'vitest';
import { displayPresentationOf, presentableBoutOf, presentableInputOf } from './presentable-bout';

/**
 * Can this bout be presented now (ruling 1823)? By its Tournament's setting and its place
 * (`@myclash/types/presentation`), with both sides known, no lock, and an Event that is not over. Anna
 * Verdier meets Chloé Marchand in the Longsword Open, a single elimination of 8.
 */

type Row = Record<string, unknown>;

const FINAL: Row = {
  presentation_step: 2,
  locked_at: null,
  red_registration_id: 'reg-anna',
  blue_registration_id: 'reg-chloe',
  red_team_id: null,
  blue_team_id: null,
  phases: {
    type: 'single_elim',
    config_json: { bracketSize: 8 },
    tournaments: { presentation_from: 'finals' },
  },
  bracket_slots: { round: 3, position: 1 },
};
const phase = (over: Row, from = 'finals') => ({
  phases: { ...(FINAL['phases'] as Row), ...over, tournaments: { presentation_from: from } },
});
/** The final's Event, in this status. */
const event = (status: string) => ({
  phases: {
    ...(FINAL['phases'] as Row),
    tournaments: { presentation_from: 'finals', events: { status } },
  },
});
const answerOf = (over: Row = {}) => presentableBoutOf(presentableInputOf({ ...FINAL, ...over }));

const YES = { presentable: true, bronze: false };
const NO = { presentable: false, bronze: false };

describe('presentableBoutOf, from a bout as a read holds it', () => {
  it.each<[string, Row, { presentable: boolean; bronze: boolean }]>([
    ['the final', {}, YES],
    ['the bronze bout', { bracket_slots: { round: 3, position: 2 } }, { ...YES, bronze: true }],
    ['a semi-final, when only finals are', { bracket_slots: { round: 2, position: 1 } }, NO],
    [
      'a semi-final, from the semi-finals',
      { bracket_slots: { round: 2, position: 1 }, ...phase({}, 'semis') },
      YES,
    ],
    [
      'the bronze bout of a second chance for bronze',
      {
        bracket_slots: { round: 6, position: 1 },
        ...phase({
          type: 'double_elim',
          config_json: {
            bracketSize: 8,
            wbRounds: 3,
            lbRounds: 3,
            secondChanceTarget: 'bronze',
            bronzeMatch: true,
          },
        }),
      },
      { ...YES, bronze: true },
    ],
    ['a Pool bout', { bracket_slots: null, ...phase({ type: 'pool' }, 'quarters') }, NO],
    ['a Swiss bout', { bracket_slots: null, ...phase({ type: 'swiss' }, 'quarters') }, NO],
    ['a bout made by hand', { bracket_slots: null, ...phase({}, 'quarters') }, NO],
    ['the final, with the setting off', phase({}, 'off'), NO],
    ['the final, locked', { locked_at: '2026-12-26T16:00:00Z' }, NO],
    ['the final of a running Event', event('running'), YES],
    ['the final of a completed Event', event('completed'), NO],
    ['the final of an archived Event', event('archived'), NO],
    ['the final, blue not known yet', { blue_registration_id: null }, NO],
    ['the final, red not known yet', { red_registration_id: null }, NO],
    [
      'the final of two teams',
      {
        red_registration_id: null,
        blue_registration_id: null,
        red_team_id: 'team-lyon',
        blue_team_id: 'team-dijon',
      },
      YES,
    ],
  ])('%s', (_name, over, answer) => expect(answerOf(over)).toEqual(answer));

  it('a row read with none of its embeds is not presentable', () => {
    expect(presentableBoutOf(presentableInputOf({}))).toEqual(NO);
  });
});

describe('displayPresentationOf, what the TV is told', () => {
  it('a presented final is at its step', () => {
    expect(displayPresentationOf(FINAL)).toEqual({
      presentable: true,
      presentationStep: 2,
      bronzeBout: false,
    });
  });

  // "Stop" is refused once the Event is over: the TV must not stay in the presentation.
  it('no step for a bout that is no longer presentable, whatever the row holds', () => {
    for (const over of [
      phase({}, 'off'),
      { locked_at: 'now' },
      { red_registration_id: null },
      event('completed'),
    ]) {
      expect(displayPresentationOf({ ...FINAL, ...over })).toEqual({
        presentable: false,
        presentationStep: null,
        bronzeBout: false,
      });
    }
  });

  it('a bout nobody presents has no step', () => {
    const answer = displayPresentationOf({ ...FINAL, presentation_step: null });
    expect(answer).toMatchObject({ presentable: true, presentationStep: null });
  });

  it('the bronze bout is named when the setting is off too: its title line reads it', () => {
    const over = { bracket_slots: { round: 3, position: 2 }, ...phase({}, 'off') };
    expect(displayPresentationOf({ ...FINAL, ...over })).toMatchObject({ bronzeBout: true });
  });
});
