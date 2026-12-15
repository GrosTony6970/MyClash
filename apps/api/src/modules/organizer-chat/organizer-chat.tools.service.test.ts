import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { buildMigrationSchema } from '../../common/testing/migration-schema';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { OrganizerChatToolsService, READ_FAILED } from './organizer-chat.tools.service';

/**
 * A read tool's result goes to the AI provider in the next turn and into the stored transcript.
 * A failed read gives the model one fixed sentence, never the error's own text, which can be the
 * database's (ruling 1175); our own refusal, which tells the model what to fix, is kept.
 */
const OTHER = 'b0000000-0000-4000-8000-0000000000aa';
const DB_TEXT = 'relation "tournaments" is locked by lea@example.com';

describe('the organiser chat’s read tools', () => {
  it('give the model a fixed sentence when a read fails, never the database’s text', async () => {
    quietFailedCalls();
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const db = mockSupabase({ tournaments: { data: null, error: { message: DB_TEXT } } });

    const result = await new OrganizerChatToolsService(db as never).executeRead(
      'event-1',
      'list_tournaments',
      {},
    );

    expect(result).toEqual({ error: READ_FAILED });
    // Our words, and they are written: no line at all would hide the failure.
    expect(logged.mock.calls.map(([line]) => line as string)).toContain(
      "The organiser chat's list_tournaments read failed: the read of tournaments: no code",
    );
    expect(JSON.stringify(logged.mock.calls)).not.toContain('lea@example.com');
  });

  it('keep their own refusal, which tells the model what to fix', async () => {
    const db = mockSupabase({ tournaments: { rows: [] } });

    const result = await new OrganizerChatToolsService(db as never).executeRead(
      'event-1',
      'list_phases',
      { tournamentId: OTHER },
    );

    expect(result).toEqual({ error: 'Tournament does not belong to this event' });
  });

  it('tell the model to list the Tournaments when it names one by its name, with one line', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    logged.mockClear();
    warned.mockClear();
    const db = mockSupabase({ tournaments: { rows: [] } });

    const result = await new OrganizerChatToolsService(db as never).executeRead(
      'event-1',
      'list_phases',
      { tournamentId: 'Longsword open' },
    );

    expect(result).toEqual({
      error:
        'tournamentId is not an id. Call list_tournaments and use the id of a Tournament it lists.',
    });
    expect(db.from).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
    expect(warned.mock.calls.map(([line]) => line)).toEqual([
      'The organiser chat named a Tournament by something that is not an id',
    ]);
  });

  it('say what a phase is, from its own column', async () => {
    const db = mockSupabase({
      tournaments: { rows: [{ id: OTHER, event_id: 'event-1' }] },
      phases: { rows: [{ id: 'p-1', tournament_id: OTHER, type: 'pool' }] },
    });

    const result = await new OrganizerChatToolsService(db as never).executeRead(
      'event-1',
      'list_phases',
      { tournamentId: OTHER },
    );

    // A Pool phase names its pool round (S2 part 2); one with none reads as round 1.
    expect(result).toEqual({ phases: [{ id: 'p-1', phaseType: 'pool', round: 1 }] });
    expect(buildMigrationSchema().columns.get('phases')).toContain('type');
  });
});
