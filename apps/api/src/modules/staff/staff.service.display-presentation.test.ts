import { describe, expect, it } from 'vitest';
import { selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { ANON, displayRow, serviceOn } from './staff.service.display.fixtures';

/**
 * The TV's payload says whether the bout can be presented, at which step it is, and whether it is
 * the bronze bout (rulings 1823, 1828). The bout is the final of a single elimination of 8.
 */

const boutOf = (from: string, over: SupabaseRow = {}, eventStatus = 'running'): SupabaseRow => {
  const phases = displayRow('m1')['phases'] as { tournaments: Record<string, unknown> };
  return displayRow('m1', {
    presentation_step: 2,
    bracket_slots: { round: 3, position: 1 },
    phases: {
      type: 'single_elim',
      config_json: { bracketSize: 8 },
      tournaments: {
        ...phases.tournaments,
        presentation_from: from,
        events: { status: eventStatus },
      },
    },
    ...over,
  });
};
const read = async (row: SupabaseRow) => {
  const { service, from } = serviceOn([row]);
  return { payload: await service.getPublicMatchDisplay('m1', ANON), from };
};

describe('StaffService.getPublicMatchDisplay: the presentation', () => {
  it('gives a presented final its step', async () => {
    const { payload } = await read(boutOf('finals'));
    expect(payload).toMatchObject({
      presentable: true,
      presentationStep: 2,
      bronzeBout: false,
      roundToken: 'F',
    });
  });

  it('names the bronze bout, which the round token calls a final', async () => {
    const { payload } = await read(boutOf('finals', { bracket_slots: { round: 3, position: 2 } }));
    expect(payload).toMatchObject({ presentable: true, bronzeBout: true, roundToken: 'F' });
  });

  // The organiser turns the setting off while the final is on the screen: the row still holds 2.
  it('gives no step once the setting leaves the bout out', async () => {
    const { payload } = await read(boutOf('off'));
    expect(payload).toMatchObject({ presentable: false, presentationStep: null });
  });

  it('gives none to a locked bout, nor to one that waits for a Fighter', async () => {
    for (const over of [{ locked_at: '2026-12-26T16:00:00Z' }, { blue_registration_id: null }]) {
      const { payload } = await read(boutOf('finals', over));
      expect(payload).toMatchObject({ presentable: false, presentationStep: null });
    }
  });

  it('gives none on an Event that is over', async () => {
    const { payload } = await read(boutOf('finals', {}, 'completed'));
    expect(payload).toMatchObject({ presentable: false, presentationStep: null });
  });

  it('a Pool bout is never presented', async () => {
    const { payload } = await read(displayRow('m1', { presentation_step: 1 }));
    expect(payload).toMatchObject({
      presentable: false,
      presentationStep: null,
      bronzeBout: false,
    });
  });

  // The double answers the whole row whatever is selected: only the string proves a column is read.
  it('reads the setting and the place of the bout, and sends the setting to nobody', async () => {
    const { payload, from } = await read(boutOf('semis'));

    const [select] = selectsFor(from, 'matches');
    expect(select).toContain(
      'phases(type,config_json,tournaments(id,name,weapon,scoring_config_json,seat_weapons,armoury,presentation_from,events(status)))',
    );
    expect(select).toContain('bracket_slots(round,position)');
    // The step and the lock are the bout's own columns.
    expect(select).toMatch(/^\*,/);
    expect(payload.tournament).toMatchObject({ id: 't-1', name: 'Longsword Open' });
    expect(payload.tournament).not.toHaveProperty('presentation_from');
    expect(payload.tournament).not.toHaveProperty('events');
  });
});
