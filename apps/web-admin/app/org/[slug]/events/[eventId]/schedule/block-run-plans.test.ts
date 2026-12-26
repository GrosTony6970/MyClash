import { describe, expect, it } from 'vitest';
import {
  blockLiceChange,
  liceSelectionChanged,
  runToUnschedule,
  runAsItStands,
} from './block-run-plans';

const placed = (id: string, liceId: string, scheduledAt: string, status = 'scheduled') => ({
  id,
  liceId,
  scheduledAt,
  status,
});

const pool = {
  kind: 'pool',
  matches: [{ id: 'm1' }, { id: 'm2' }],
};

describe('runToUnschedule', () => {
  it('takes the bouts of the run, and no other', () => {
    const matches = [
      placed('m1', 'lice-1', '2026-08-15T09:00:00Z'),
      placed('m2', 'lice-1', '2026-08-15T09:05:00Z'),
      placed('m9', 'lice-2', '2026-08-15T09:00:00Z'),
    ];
    expect(runToUnschedule({ block: pool, matches })).toEqual(['m1', 'm2']);
  });

  it('leaves the bouts that have started, and declines a run that has only those', () => {
    const fought = placed('m1', 'lice-1', '2026-08-15T09:00:00Z', 'completed');
    const waiting = placed('m2', 'lice-1', '2026-08-15T09:05:00Z');
    expect(runToUnschedule({ block: pool, matches: [fought, waiting] })).toEqual(['m2']);
    const alone = { ...pool, matches: [{ id: 'm1' }] };
    expect(runToUnschedule({ block: alone, matches: [fought] })).toBeNull();
  });

  it.each(['bracket', 'other'])('unschedules a run of kind %s too', (kind) => {
    const matches = [placed('m1', 'lice-1', '2026-08-15T09:00:00Z')];
    expect(runToUnschedule({ block: { kind, matches: [{ id: 'm1' }] }, matches })).toEqual(['m1']);
  });

  /**
   * A programme bar's × DELETES the bar instead. Returning bouts here would
   * unschedule the fights sitting under a break and leave the break in place.
   */
  it('declines a programme bar, whose × deletes rather than unschedules', () => {
    const matches = [placed('m1', 'lice-1', '2026-08-15T12:00:00Z')];
    const block = { kind: 'break', matches: [{ id: 'm1' }] };
    expect(runToUnschedule({ block, matches })).toBeNull();
  });

  it('declines a run with no fight the board knows about', () => {
    expect(runToUnschedule({ block: pool, matches: [] })).toBeNull();
    const matches = [placed('m1', 'lice-1', '2026-08-15T09:00:00Z')];
    expect(runToUnschedule({ block: { ...pool, matches: [] }, matches })).toBeNull();
  });
});

describe('liceSelectionChanged', () => {
  /** The popover appends checkboxes in click order, so the same two lices
   *  ticked the other way round is the same selection. */
  it('ignores the order the operator ticked them in', () => {
    expect(liceSelectionChanged(['a', 'b'], ['b', 'a'])).toBe(false);
  });

  it('reports an added, a removed and a swapped lice', () => {
    expect(liceSelectionChanged(['a'], ['a', 'b'])).toBe(true);
    expect(liceSelectionChanged(['a', 'b'], ['a'])).toBe(true);
    expect(liceSelectionChanged(['a'], ['b'])).toBe(true);
  });

  it('reports nothing for an unchanged selection, including an empty one', () => {
    expect(liceSelectionChanged([], [])).toBe(false);
    expect(liceSelectionChanged(['a'], ['a'])).toBe(false);
  });
});

describe('blockLiceChange', () => {
  /** Which fight may share a lice with which depends on the tree, so the server
   *  owns a bracket re-fan. */
  it('sends a bracket to the branch-aware re-fan across every chosen lice', () => {
    expect(
      blockLiceChange({ kind: 'bracket', matches: [{ id: 'm1' }, { id: 'm2' }] }, ['l1', 'l2']),
    ).toEqual({ mode: 'refan', matchIds: ['m1', 'm2'], liceIds: ['l1', 'l2'] });
  });

  /** A pool has no branch structure: it relocates onto the first lice
   *  client-side, exactly as dragging it there would. */
  it('relocates a pool onto the first chosen lice and ignores the rest', () => {
    expect(blockLiceChange(pool, ['l1', 'l2'])).toEqual({
      mode: 'relocate',
      matchIds: ['m1', 'm2'],
      liceId: 'l1',
    });
  });

  it('treats a loose cluster like a pool', () => {
    expect(blockLiceChange({ kind: 'other', matches: [{ id: 'm1' }] }, ['l1'])).toEqual({
      mode: 'relocate',
      matchIds: ['m1'],
      liceId: 'l1',
    });
  });

  it('declines an empty selection — there is nowhere to move the run to', () => {
    expect(blockLiceChange(pool, [])).toBeNull();
    expect(blockLiceChange({ kind: 'bracket', matches: [{ id: 'm1' }] }, [])).toBeNull();
  });
});

describe('runAsItStands', () => {
  const block = {
    startIso: '2026-06-06T05:30:00.000Z',
    matches: [
      { id: 'a', liceId: 'l1', startIso: '2026-06-06T05:30:00.000Z' },
      { id: 'b', liceId: 'l1', startIso: '2026-06-06T05:35:00.000Z' },
    ],
  };

  const saturday = (iso: string) => iso.startsWith('2026-06-06');

  it('has the place each bout has now, and starts with the first of them', () => {
    const now = [
      { id: 'b', liceId: 'l2', scheduledAt: '2026-06-06T07:00:00+00:00' },
      { id: 'a', liceId: 'l2', scheduledAt: '2026-06-06T07:05:00+00:00' },
    ];
    expect(runAsItStands(block, now, saturday)).toEqual({
      startIso: '2026-06-06T07:00:00+00:00',
      matches: [
        { id: 'a', liceId: 'l2', startIso: '2026-06-06T07:05:00+00:00' },
        { id: 'b', liceId: 'l2', startIso: '2026-06-06T07:00:00+00:00' },
      ],
    });
  });

  it('leaves out a bout taken off the board, or moved to another day', () => {
    const b = { id: 'b', liceId: 'l1', scheduledAt: '2026-06-06T07:00:00+00:00' };
    const run = {
      startIso: b.scheduledAt,
      matches: [{ id: 'b', liceId: 'l1', startIso: b.scheduledAt }],
    };
    const off = { id: 'a', liceId: null, scheduledAt: null };
    const friday = { id: 'a', liceId: 'l1', scheduledAt: '2026-06-05T07:00:00+00:00' };
    expect(runAsItStands(block, [off, b], saturday)).toEqual(run);
    expect(runAsItStands(block, [friday, b], saturday)).toEqual(run);
    expect(runAsItStands(block, [friday], saturday)).toBeNull();
  });
});
