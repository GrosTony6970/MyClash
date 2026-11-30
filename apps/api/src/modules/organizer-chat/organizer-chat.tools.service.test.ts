import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { OrganizerChatToolsService, READ_FAILED } from './organizer-chat.tools.service';

/**
 * A read tool's result goes to the AI provider in the next turn and into the stored transcript.
 * A failed read gives the model one fixed sentence, never the error's own text, which can be the
 * database's (ruling 1175); our own refusal, which tells the model what to fix, is kept.
 */
const DB_TEXT = 'relation "tournaments" is locked by lea@example.com';

describe('the organiser chat’s read tools', () => {
  it('give the model a fixed sentence when a read fails, never the database’s text', async () => {
    quietDatabaseLog();
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const db = mockSupabase({ tournaments: { data: null, error: { message: DB_TEXT } } });

    const result = await new OrganizerChatToolsService(db as never).executeRead(
      'event-1',
      'list_tournaments',
      {},
    );

    expect(result).toEqual({ error: READ_FAILED });
    expect(JSON.stringify(logged.mock.calls)).not.toContain('lea@example.com');
  });

  it('keep their own refusal, which tells the model what to fix', async () => {
    const db = mockSupabase({ tournaments: { rows: [] } });

    const result = await new OrganizerChatToolsService(db as never).executeRead(
      'event-1',
      'list_phases',
      { tournamentId: 't-other' },
    );

    expect(result).toEqual({ error: 'Tournament does not belong to this event' });
  });
});
