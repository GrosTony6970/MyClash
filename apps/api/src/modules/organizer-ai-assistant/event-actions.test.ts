import { describe, expect, it } from 'vitest';
import { END_BEFORE_START } from '../events/date-window';
import {
  EVENT_STATUS_RULE,
  eventActionFaults,
  eventActionMisfit,
  eventSettingsAction,
  eventStatusAction,
  readableEventSettings,
  readableEventStatus,
  type EventNow,
} from './event-actions';

/**
 * Claude's Event drafts (slice S3; rulings 1049, 1050): the checks the draft engine and the tools
 * share (review M1), the values each action keeps as it was drafted (M3), the status rule (B1),
 * and the words the history shows.
 */

/** The Lyon Open as it is now: a draft standard Event, never published. */
const LYON: EventNow = {
  name: 'Lyon Open',
  start_date: '2027-02-13',
  end_date: '2027-02-14',
  city: 'Lyon',
  country: 'FR',
  timezone: 'Europe/Paris',
  event_kind: 'standard',
  photo_mode: 'off',
  status: 'draft',
  first_published_at: null,
};

const MOVE = {
  kind: 'update_event',
  changes: { startDate: '2027-02-20', endDate: '2027-02-21' },
  before: { startDate: '2027-02-13', endDate: '2027-02-14' },
};

describe('eventSettingsAction: what a settings draft stores', () => {
  it('keeps only the settings that change, each with its value now', () => {
    expect(
      eventSettingsAction(LYON, {
        name: 'Lyon Open',
        startDate: '2027-02-20',
        endDate: '2027-02-21',
        city: null,
      }),
    ).toEqual({
      kind: 'update_event',
      changes: { startDate: '2027-02-20', endDate: '2027-02-21', city: null },
      before: { startDate: '2027-02-13', endDate: '2027-02-14', city: 'Lyon' },
    });
  });

  it('is null when nothing changes', () => {
    expect(eventSettingsAction(LYON, { name: 'Lyon Open', city: 'Lyon' })).toBeNull();
  });
});

describe('eventActionFaults: the draft check of a settings draft', () => {
  it('passes a draft of allowed settings, each with its value as drafted', () => {
    expect(eventActionFaults(MOVE)).toEqual([]);
  });

  it.each([
    ['status', 'published'],
    ['slug', 'lyon-2027'],
    ['logoUrl', 'https://example.org/logo.png'],
    ['aiSpendCapEur', 50],
    ['workshopSelfJoin', true],
  ])('refuses a change of %s: not a setting Claude may change', (field, value) => {
    const action = { kind: 'update_event', changes: { [field]: value }, before: { [field]: null } };
    expect(eventActionFaults(action)).toEqual([expect.stringContaining(`"${field}"`)]);
  });

  it("refuses a value the Event's own schema refuses", () => {
    const action = { kind: 'update_event', changes: { name: 'L' }, before: { name: 'Lyon Open' } };
    expect(eventActionFaults(action)).toEqual([expect.stringMatching(/^Event setting name: /)]);
  });

  it('refuses a draft that changes nothing', () => {
    expect(eventActionFaults({ kind: 'update_event', changes: {}, before: {} })).toEqual([
      'An Event settings draft must change at least one setting',
    ]);
  });

  it.each([
    ['no before', { kind: 'update_event', changes: { city: 'Paris' } }],
    ['a before short of a change', { ...MOVE, before: { startDate: '2027-02-13' } }],
    ['a before of another setting', { ...MOVE, before: { startDate: 'x', city: 'Lyon' } }],
    ['a before that is no text', { ...MOVE, before: { startDate: 13, endDate: '2027-02-14' } }],
  ])('refuses %s (M3: the value each setting had)', (_, action) => {
    expect(eventActionFaults(action)).toEqual([
      'An Event settings draft must hold the value each setting had when it was made',
    ]);
  });

  it('refuses an end before the start when the draft moves both', () => {
    const action = { ...MOVE, changes: { startDate: '2027-02-21', endDate: '2027-02-20' } };
    expect(eventActionFaults(action)).toEqual([END_BEFORE_START]);
  });
});

describe('eventActionFaults: the status rule (B1)', () => {
  it.each([
    [{ status: 'published', before: 'draft', announces: true }],
    [{ status: 'draft', before: 'published' }],
  ])('passes %o', (fields) => {
    expect(eventActionFaults({ kind: 'set_event_status', ...fields })).toEqual([]);
  });

  it.each(['completed', 'archived', 'running'])('refuses a draft to %s', (status) => {
    expect(eventActionFaults({ kind: 'set_event_status', status, before: 'published' })).toEqual([
      'An Event status draft publishes the Event or puts it back to draft',
    ]);
  });

  it.each([
    ['published', 'running'],
    ['published', 'published'],
    ['draft', 'completed'],
    ['draft', 'draft'],
  ])('refuses %s from %s', (status, before) => {
    const action = { kind: 'set_event_status', status, before, announces: false };
    expect(eventActionFaults(action)).toEqual([EVENT_STATUS_RULE]);
  });

  it('refuses a publish that does not say whether it announces', () => {
    const action = { kind: 'set_event_status', status: 'published', before: 'draft' };
    expect(eventActionFaults(action)).toEqual([
      'An Event publish draft must say whether it announces the Event',
    ]);
  });
});

describe('eventStatusAction: who a publish tells', () => {
  it("a standard Event's first publish announces it", () => {
    expect(eventStatusAction(LYON, 'published')).toEqual({
      kind: 'set_event_status',
      status: 'published',
      before: 'draft',
      announces: true,
    });
  });

  it.each([
    ['a test Event', { event_kind: 'test' }],
    ['a club Event', { event_kind: 'club' }],
    ['a second publish', { first_published_at: '2027-01-02T10:00:00.000Z' }],
  ])('%s tells nobody', (_, over) => {
    expect(eventStatusAction({ ...LYON, ...over }, 'published')).toMatchObject({
      announces: false,
    });
  });

  it('a return to draft holds no announcement', () => {
    expect(eventStatusAction({ ...LYON, status: 'published' }, 'draft')).toEqual({
      kind: 'set_event_status',
      status: 'draft',
      before: 'published',
    });
  });
});

describe('eventActionMisfit: the Event as it is at Apply (M3, B1)', () => {
  it('lets a settings draft run on the Event as shown', () => {
    expect(eventActionMisfit(LYON, MOVE)).toBeNull();
  });

  it('refuses a settings draft when a setting it changes moved since', () => {
    expect(eventActionMisfit({ ...LYON, end_date: '2027-02-15' }, MOVE)).toEqual({
      changed: true,
    });
  });

  it('ignores a setting the draft does not change', () => {
    expect(eventActionMisfit({ ...LYON, city: 'Villeurbanne' }, MOVE)).toBeNull();
  });

  it('refuses a new start past the end the Event holds now', () => {
    const action = {
      kind: 'update_event',
      changes: { startDate: '2027-02-20' },
      before: { startDate: '2027-02-13' },
    };
    expect(eventActionMisfit(LYON, action)).toEqual({ rule: END_BEFORE_START });
  });

  const PUBLISH = {
    kind: 'set_event_status',
    status: 'published',
    before: 'draft',
    announces: true,
  };

  it('lets a publish run on the Event as shown', () => {
    expect(eventActionMisfit(LYON, PUBLISH)).toBeNull();
  });

  it.each(['running', 'completed', 'archived'])(
    'refuses by the rule when the Event is %s since',
    (status) => {
      expect(eventActionMisfit({ ...LYON, status }, PUBLISH)).toEqual({ rule: EVENT_STATUS_RULE });
    },
  );

  it('refuses as not shown when the Event was published in between', () => {
    expect(eventActionMisfit({ ...LYON, status: 'published' }, PUBLISH)).toEqual({
      changed: true,
    });
  });

  it('refuses as not shown when the announcement promised changed', () => {
    expect(eventActionMisfit({ ...LYON, event_kind: 'test' }, PUBLISH)).toEqual({ changed: true });
  });
});

describe('the words of an Event draft (the history reads what the draft stored)', () => {
  it('names each change, before and after, in the order of the settings', () => {
    const action = {
      kind: 'update_event',
      changes: { city: null, name: 'Lyon Open 2027', eventKind: 'club', photoMode: 'live' },
      before: { city: 'Lyon', name: 'Lyon Open', eventKind: 'standard', photoMode: 'off' },
    };
    expect(readableEventSettings(action)).toEqual({
      kind: 'update_event',
      changes: [
        { field: 'name', before: 'Lyon Open', after: 'Lyon Open 2027' },
        { field: 'city', before: 'Lyon', after: null },
        { field: 'eventKind', before: 'standard', after: 'club' },
        { field: 'photoMode', before: 'off', after: 'live' },
      ],
      recomputesLeagues: true,
    });
  });

  it.each([
    ['test', 'club', false],
    ['club', 'standard', true],
    ['standard', 'test', true],
  ])('a kind from %s to %s recomputes the leagues: %s', (from, to, recomputes) => {
    const action = {
      kind: 'update_event',
      changes: { eventKind: to },
      before: { eventKind: from },
    };
    expect(readableEventSettings(action)).toMatchObject({ recomputesLeagues: recomputes });
  });

  it('shows no value it cannot word: an unknown kind, a uuid, a key no setting has', () => {
    const action = {
      kind: 'update_event',
      changes: {
        eventKind: 'gala',
        name: 'Open 3f2a0000-0000-4000-8000-000000000001',
        status: 'x',
      },
      before: { eventKind: 'standard', name: 'Lyon Open', status: 'draft' },
    };
    // Unknown, never "no value": a city cleared reads null, these do not.
    expect(readableEventSettings(action)).toEqual({
      kind: 'update_event',
      changes: [
        { field: 'name', before: 'Lyon Open', after: { unknown: true } },
        { field: 'eventKind', before: 'standard', after: { unknown: true } },
      ],
      // An unknown kind reads as standard (`asEventKind`, fail visible): no league change.
      recomputesLeagues: false,
    });
  });

  it('reads a value of no text, or a before it lost, as unknown; a cleared one as none', () => {
    const action = {
      kind: 'update_event',
      changes: { city: null, country: 42, photoMode: 'drone' },
      before: { city: 'Lyon', photoMode: 'off' },
    };
    expect(readableEventSettings(action)).toMatchObject({
      changes: [
        { field: 'city', before: 'Lyon', after: null },
        { field: 'country', before: { unknown: true }, after: { unknown: true } },
        { field: 'photoMode', before: 'off', after: { unknown: true } },
      ],
    });
  });

  it('names a publish with its announcement, and a return to draft', () => {
    expect(readableEventStatus({ status: 'published', announces: true })).toEqual({
      kind: 'set_event_status',
      status: 'published',
      announces: true,
    });
    expect(readableEventStatus({ status: 'draft', announces: true })).toEqual({
      kind: 'set_event_status',
      status: 'draft',
      announces: false,
    });
    expect(readableEventStatus({ status: 'archived' })).toEqual({ kind: 'unsupported' });
  });
});
