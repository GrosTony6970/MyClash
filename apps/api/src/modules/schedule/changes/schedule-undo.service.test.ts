import { ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANONYMOUS_USER_ID } from '../../../common/auth/request-user';
import { quietFailedCalls } from '../../../common/testing/quiet-failed-calls';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../../common/testing/supabase-chain';
import { ScheduleChangesService } from './schedule-changes.service';
import { ScheduleUndoService } from './schedule-undo.service';

beforeEach(quietFailedCalls);

const ALICE = 'alice';
const place = (scheduled_at: string | null, over: SupabaseRow = {}): SupabaseRow => ({
  lice_id: 'lice-1',
  scheduled_at,
  planned_duration_override_minutes: null,
  pinned: false,
  ...over,
});
/** A dropped bout C, and A that made room. */
const BOUTS = [
  { id: 'a', from: place('T10:00'), to: place('T10:10') },
  { id: 'c', from: place('T15:00', { planned_duration_override_minutes: 7 }), to: place('T10:00') },
];
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const change = (over: SupabaseRow = {}): SupabaseRow => ({
  id: 'change-1',
  event_id: 'event-1',
  user_id: ALICE,
  kind: 'place',
  bars: [],
  bouts: BOUTS,
  created_at: ago(1),
  undone_at: null,
  ...over,
});
const lunch: SupabaseRow = {
  day_index: 1,
  block_type: 'break',
  label: null,
  name_kind: 'lunch',
  competition_id: null,
  competition_phase: null,
  competition_round: 1,
};

interface Setup {
  changes?: SupabaseRow[];
  bouts?: SupabaseRow[];
  answer?: unknown;
  status?: string;
}
function setup(over: Setup = {}) {
  const bouts = over.bouts ?? BOUTS.map(({ id, to }) => ({ id, status: 'scheduled', ...to }));
  const db = mockSupabase(
    {
      events: {
        rows: [{ id: 'event-1', organization_id: 'org-1', status: over.status ?? 'running' }],
      },
      event_programme_blocks: { rows: [] },
      // Open from 08:00 to 19:00, the sheet's own defaults.
      event_programme_configs: { rows: [] },
      lices: { rows: [{ id: 'lice-1', event_id: 'event-1' }] },
      matches: {
        rows: bouts.map((bout) => ({ ...bout, 'phases.tournaments.event_id': 'event-1' })),
      },
      schedule_changes: { rows: over.changes ?? [change()] },
    },
    {
      apply_schedule_change: () => ({
        data: over.answer === undefined ? { answer: 'done', kept: [] } : over.answer,
        error: null,
      }),
    },
  );
  const orgs = { assertOrgRole: vi.fn(async () => undefined) };
  const placement = { placeMatches: vi.fn(async () => undefined) };
  const alerts = { refresh: vi.fn(async () => undefined) };
  const service = new ScheduleUndoService(
    db as never,
    orgs as never,
    new ScheduleChangesService(db as never, orgs as never),
    placement as never,
    alerts as never,
  );
  const press = (redo = false, userId = ALICE) =>
    service.press({ eventId: 'event-1', changeId: 'change-1', userId, redo });
  return { db, orgs, placement, alerts, service, press };
}

describe('Undo and Redo', () => {
  it('ask the database for this change of this person, and tell the alerts of what moved', async () => {
    const { db, alerts, press } = setup();
    await expect(press()).resolves.toEqual({ answer: 'done', kept: [] });
    expect(db.rpc.mock.calls).toEqual([
      [
        'apply_schedule_change',
        { p_change: 'change-1', p_event: 'event-1', p_user: ALICE, p_redo: false },
      ],
    ]);
    expect(alerts.refresh.mock.calls).toEqual([[['a', 'c']]]);
  });

  it('ask that the old pistes are free, at the length each bout had, and write nothing there', async () => {
    const { placement, press } = setup();
    await press();
    expect(placement.placeMatches.mock.calls).toEqual([
      [
        'event-1',
        [
          {
            matchId: 'a',
            liceId: 'lice-1',
            scheduledAt: 'T10:00',
            plannedDurationOverrideMinutes: null,
          },
          {
            matchId: 'c',
            liceId: 'lice-1',
            scheduledAt: 'T15:00',
            plannedDurationOverrideMinutes: 7,
          },
        ],
        { checkOnly: true, undoOf: ['a', 'c'] },
      ],
    ]);
  });

  it('move nothing when another bout holds the old place: the change stays on the list', async () => {
    const { db, placement, press } = setup();
    placement.placeMatches.mockRejectedValueOnce(new ConflictException('piste busy'));
    await expect(press()).rejects.toBeInstanceOf(ConflictException);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it('put no bar back outside the hours of its day, which were cut since (ruling 1878)', async () => {
    const at = (start_time: string, end_time: string) => ({ ...lunch, start_time, end_time });
    const [noon, evening] = [at('12:00:00', '13:00:00'), at('19:00:00', '20:00:00')];
    const undoOf = (from: SupabaseRow | null, to: SupabaseRow | null) =>
      setup({ changes: [change({ kind: 'move_bar', bouts: [], bars: [{ id: 'l', from, to }] })] });
    const response = {
      code: 'outside_day_hours',
      dayIndex: 1,
      thing: { name: { nameKind: 'lunch' } },
    };
    for (const to of [noon, null]) {
      const { db, press } = undoOf(evening, to);
      await expect(press()).rejects.toMatchObject({ response });
      expect(db.rpc).not.toHaveBeenCalled();
    }
    // Back inside, taken away, or given its old name where it stands: nothing new is outside.
    for (const from of [noon, null, { ...evening, label: 'Dinner' }]) {
      await expect(undoOf(from, evening).press()).resolves.toMatchObject({ answer: 'done' });
    }
  });

  // The bout in the way never moves again, so neither can the change: it would stand before every older one.
  it('take the change off the list when the bout in the way has started', async () => {
    const outsider = (status: string) => ({ id: 'x', status, ...place('T10:00') });
    const busy = new ConflictException({ code: 'piste_busy', conflictingMatchId: 'x' });
    for (const [status, dropped] of [
      ['running', ['change-1']],
      ['scheduled', []],
    ] as const) {
      const bouts = BOUTS.map(({ id, to }) => ({ id, status: 'scheduled', ...to }));
      const { db, placement, press } = setup({ bouts: [...bouts, outsider(status)] });
      placement.placeMatches.mockRejectedValueOnce(busy);
      await expect(press()).rejects.toBe(busy);
      expect(db.writes.map((write) => write.filters[0]!.args[1])).toEqual(dropped);
      expect(db.rpc).not.toHaveBeenCalled();
    }
  });

  it('ask for no piste for a bout whose mark alone changes', async () => {
    const freed = { id: 'a', from: place('T10:00', { pinned: true }), to: place('T10:00') };
    const { placement, press } = setup({
      bouts: [{ id: 'a', status: 'scheduled', ...place('T10:00') }],
      changes: [change({ kind: 'free', bouts: [freed] })],
    });
    await expect(press()).resolves.toMatchObject({ answer: 'done' });
    expect((placement.placeMatches.mock.calls[0] as unknown[])[1]).toEqual([]);
  });

  it('are refused on a completed Event for what is closed there, and for nothing else', async () => {
    const on = (kind: string) => setup({ status: 'completed', changes: [change({ kind })] });
    for (const kind of ['generate', 'reset', 'delete_bar']) {
      const { db, service, press } = on(kind);
      await expect(press(), kind).rejects.toMatchObject({ response: { code: 'event_completed' } });
      expect(db.rpc).not.toHaveBeenCalled();
      // And the button is off.
      expect((await service.list('event-1', ALICE)).undo, kind).toBeNull();
    }
    const moved = on('place');
    await expect(moved.press()).resolves.toMatchObject({ answer: 'done' });
    expect((await moved.service.list('event-1', ALICE)).undo?.id).toBe('change-1');
    // A bar may be added there, so it may be taken back: hidden, it would close Undo for the older changes.
    await expect(on('add_bar').press()).resolves.toMatchObject({ answer: 'done' });
  });

  it('leave a started bout out of the piste check, and out of the alerts', async () => {
    const { placement, alerts, press } = setup({
      bouts: [
        { id: 'a', status: 'running', ...place('T10:10') },
        { id: 'c', status: 'scheduled', ...place('T10:00') },
      ],
      answer: { answer: 'done', kept: ['a'] },
    });
    await expect(press()).resolves.toEqual({ answer: 'done', kept: ['a'] });
    const [, asked, options] = placement.placeMatches.mock.calls[0] as unknown as [
      string,
      Array<{ matchId: string }>,
      { undoOf: string[] },
    ];
    expect(asked.map((row) => row.matchId)).toEqual(['c']);
    // The one that stays does not hold the others back (ruling 1862), where it stands now.
    expect(options.undoOf).toEqual(['a', 'c']);
    expect(alerts.refresh.mock.calls).toEqual([[['c']]]);
  });

  // The function names what somebody changed, or says that it is gone: a busy piste is not the news.
  it.each([
    [
      'somebody moved one of the bouts',
      [
        { id: 'a', status: 'scheduled', ...place('T18:00') },
        { id: 'c', status: 'scheduled', ...place('T10:00') },
      ],
      BOUTS,
    ],
    [
      'the old piste is gone',
      undefined,
      [{ ...BOUTS[0]!, from: place('T10:00', { lice_id: 'lice-gone' }) }, BOUTS[1]!],
    ],
    ['one of the bouts is gone', [{ id: 'c', status: 'scheduled', ...place('T10:00') }], BOUTS],
  ])('do not ask for free pistes when %s', async (_, bouts, bouts_) => {
    const { placement, alerts, press } = setup({
      ...(bouts ? { bouts } : {}),
      changes: [change({ bouts: bouts_ })],
      answer: { answer: 'gone' },
    });
    await expect(press()).resolves.toEqual({ answer: 'gone' });
    expect(placement.placeMatches).not.toHaveBeenCalled();
    expect(alerts.refresh).not.toHaveBeenCalled();
  });

  it("answer none for somebody else's change, and for one the database no longer has", async () => {
    const other = setup();
    await expect(other.press(false, 'bob')).resolves.toEqual({ answer: 'none' });
    expect(other.db.rpc).not.toHaveBeenCalled();
    await expect(setup({ answer: null }).press()).resolves.toEqual({ answer: 'none' });
    const yesterday = setup({ changes: [change({ created_at: ago(25) })] });
    await expect(yesterday.press()).resolves.toEqual({ answer: 'none' });
    expect(yesterday.db.rpc).not.toHaveBeenCalled();
  });

  it('are for an editor of the club', async () => {
    const { db, orgs, press } = setup();
    orgs.assertOrgRole.mockRejectedValueOnce(new ForbiddenException('not an editor'));
    await expect(press()).rejects.toBeInstanceOf(ForbiddenException);
    await expect(press(false, ANONYMOUS_USER_ID)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe('what the two buttons read', () => {
  it("is this person's last change, and the last one undone", async () => {
    const { db, service } = setup({
      changes: [
        change({ id: 'older', created_at: ago(3) }),
        change({ id: 'last', created_at: ago(1) }),
        change({ id: 'bob', user_id: 'bob', created_at: ago(0.5) }),
        change({ id: 'elsewhere', event_id: 'event-2', created_at: ago(0.5) }),
        change({ id: 'undone-first', undone_at: ago(0.3) }),
        change({ id: 'undone-last', undone_at: ago(0.2) }),
      ],
    });
    const list = await service.list('event-1', ALICE);
    expect([list.undo?.id, list.redo?.id]).toEqual(['last', 'undone-last']);
    expect(selectsFor(db.from, 'schedule_changes')).toEqual([
      'id, kind, bars, bouts',
      'id, kind, bars, bouts',
    ]);
  });

  it('is nothing after 24 hours', async () => {
    const { service } = setup({ changes: [change({ created_at: ago(25) })] });
    await expect(service.list('event-1', ALICE)).resolves.toEqual({ undo: null, redo: null });
  });

  it('says what the change did, and where the plan goes', async () => {
    const summary = async (over: SupabaseRow) =>
      (await setup({ changes: [change(over)] }).service.list('event-1', ALICE)).undo;
    const off = place(null, { lice_id: null });
    await expect(summary({})).resolves.toEqual({
      id: 'change-1',
      kind: 'place',
      boutIds: ['a', 'c'],
      bouts: 'moved',
      bars: [],
      goesTo: { dayIndexes: [], starts: ['T10:00', 'T15:00'] },
    });
    await expect(
      summary({ bouts: [{ id: 'a', from: place('T10:00'), to: BOUTS[1]!.from }] }),
    ).resolves.toMatchObject({ bouts: 'moved' });
    const longer = place('T10:00', { planned_duration_override_minutes: 9 });
    await expect(
      summary({ bouts: [{ id: 'a', from: place('T10:00'), to: longer }] }),
    ).resolves.toMatchObject({ bouts: 'length' });
    await expect(
      summary({ bouts: [{ id: 'a', from: off, to: place('T10:10') }] }),
    ).resolves.toMatchObject({
      bouts: 'placed',
      goesTo: { starts: ['T10:10'] },
    });
    await expect(
      summary({ bouts: [{ id: 'a', from: place('T10:00'), to: off }] }),
    ).resolves.toMatchObject({
      bouts: 'taken_off',
      goesTo: { starts: ['T10:00'] },
    });
    await expect(
      summary({ kind: 'delete_bar', bouts: [], bars: [{ id: 'l', from: lunch, to: null }] }),
    ).resolves.toEqual({
      id: 'change-1',
      kind: 'delete_bar',
      boutIds: [],
      bouts: null,
      bars: [
        {
          id: 'l',
          blockType: 'break',
          label: null,
          nameKind: 'lunch',
          competitionId: null,
          competitionPhase: null,
          competitionRound: 1,
        },
      ],
      goesTo: { dayIndexes: [1], starts: [] },
    });
  });

  it('names one start an hour, and each day once', async () => {
    const start = (minute: string) => place(`2026-10-01T10:${minute}:00+00:00`);
    const bouts = ['00', '10', '20'].map((m) => ({ id: m, from: start(m), to: place(null) }));
    const bars = [0, 1, 1].map((day_index, i) => ({
      id: `bar-${i}`,
      from: { ...lunch, day_index },
      to: null,
    }));
    const { undo } = await setup({ changes: [change({ bouts, bars })] }).service.list(
      'event-1',
      ALICE,
    );
    expect(undo?.goesTo).toEqual({ dayIndexes: [0, 1], starts: ['2026-10-01T10:00:00+00:00'] });
  });

  it('names first the bar that was moved, before the bars it pushed', async () => {
    const bar = (id: string, from: string, to: string) => ({
      id,
      from: { ...lunch, start_time: from },
      to: { ...lunch, start_time: to },
    });
    const bars = [bar('finals', '16:00:00', '18:00:00'), bar('lunch', '12:00:00', '14:00:00')];
    const { service } = setup({ changes: [change({ kind: 'edit_bar', bouts: [], bars })] });
    const { undo } = await service.list('event-1', ALICE);
    expect(undo?.bars.map(({ id }) => id)).toEqual(['lunch', 'finals']);
  });

  it('points Undo at the day the bar comes back to, and Redo at the day it goes to', async () => {
    const bars = [{ id: 'l', from: lunch, to: { ...lunch, day_index: 2 } }];
    const { service } = setup({
      changes: [
        change({ bouts: [], bars }),
        change({ id: 'undone', bouts: [], bars, undone_at: ago(0.5) }),
      ],
    });
    const { undo, redo } = await service.list('event-1', ALICE);
    expect([undo?.goesTo, redo?.goesTo]).toEqual([
      { dayIndexes: [1], starts: [] },
      { dayIndexes: [2], starts: [] },
    ]);
  });

  it('is for a member of the club who is signed in', async () => {
    const { db, orgs, service } = setup();
    await expect(service.list('event-1', ANONYMOUS_USER_ID)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    orgs.assertOrgRole.mockRejectedValueOnce(new ForbiddenException('not a member'));
    await expect(service.list('event-1', ALICE)).rejects.toBeInstanceOf(ForbiddenException);
    expect(selectsFor(db.from, 'schedule_changes')).toEqual([]);
  });
});
