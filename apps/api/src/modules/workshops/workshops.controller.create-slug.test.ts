/**
 * A new Workshop's link name (its slug) is checked (finding E5). The API took any text: a slug
 * with an accent, a space or a slash reached the database, and its public link
 * (`/e/<event>/workshops/<slug>`) then broke or pointed elsewhere.
 *
 * The body type is read from the route's own parameter metadata, so the test holds the class the
 * route really declares.
 */
import 'reflect-metadata';
import type { ArgumentMetadata } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { WorkshopsController } from './workshops.controller';

const pipe = new ZodOrClassValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

const paramTypes = Reflect.getMetadata(
  'design:paramtypes',
  WorkshopsController.prototype,
  'create',
) as unknown[];
const meta: ArgumentMetadata = {
  type: 'body',
  metatype: paramTypes[1] as ArgumentMetadata['metatype'],
  data: '',
};

describe('POST events/:eventId/workshops slug', () => {
  it('takes lowercase letters, digits and hyphens', async () => {
    const body = { title: 'Épée longue', slug: 'epee-longue-2' };
    await expect(pipe.transform(body, meta)).resolves.toMatchObject(body);
  });

  it.each(['épée-longue', 'Epee', 'epee longue', 'a/b', ''])('refuses %j', async (slug) => {
    await expect(pipe.transform({ title: 'Épée longue', slug }, meta)).rejects.toThrow(
      BadRequestException,
    );
  });
});
