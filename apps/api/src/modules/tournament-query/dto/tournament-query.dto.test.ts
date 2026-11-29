import 'reflect-metadata';
import { BadRequestException, type ArgumentMetadata } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ZodOrClassValidationPipe } from '../../../common/zod-or-class-validation.pipe';
import {
  QUERY_ACCESS_POLICIES,
  TournamentQueryDto,
  TournamentQuerySettingsDto,
} from './tournament-query.dto';

/** Ruling 988: the "coaches" access setting is gone; three settings are left. */
describe('the query settings schema', () => {
  const schema = TournamentQuerySettingsDto.schema;

  it('lists exactly three access settings', () => {
    expect([...QUERY_ACCESS_POLICIES]).toEqual([
      'organizers_only',
      'organizers_head_judges',
      'anyone_with_tournament_access',
    ]);
  });

  it.each(QUERY_ACCESS_POLICIES)('accepts %s', (accessPolicy) => {
    expect(schema.safeParse({ accessPolicy }).success).toBe(true);
  });

  it('refuses the removed coaches setting', () => {
    expect(schema.safeParse({ accessPolicy: 'organizers_head_judges_coaches' }).success).toBe(
      false,
    );
  });
});

/**
 * The body of a question and of its estimate (rulings 1138, 1140): the screen's language rides
 * along, and the answer is worded in it. Driven through the global pipe, as a request meets it.
 */
describe('the question body', () => {
  const pipe = new ZodOrClassValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const body: ArgumentMetadata = { type: 'body', metatype: TournamentQueryDto, data: '' };

  it.each(['en', 'fr'])('takes the %s screen', async (locale) => {
    await expect(pipe.transform({ question: 'Top 5', locale }, body)).resolves.toEqual({
      question: 'Top 5',
      locale,
    });
  });

  it('refuses a question with no language, rather than answer it in English', async () => {
    await expect(pipe.transform({ question: 'Top 5' }, body)).rejects.toThrow(BadRequestException);
  });

  it('refuses a language the app has no words for', async () => {
    await expect(pipe.transform({ question: 'Top 5', locale: 'de' }, body)).rejects.toThrow(
      BadRequestException,
    );
  });
});
