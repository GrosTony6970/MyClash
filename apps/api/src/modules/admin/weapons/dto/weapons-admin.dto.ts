import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { weaponNameKey } from '../../../hema-ratings/weapon-names';

const createWeaponSchema = z
  .object({
    // Display name; the slug is derived server-side via slugify().
    name: z.string().min(1).max(100),
  })
  .strict();
export class CreateWeaponDto extends createZodDto(createWeaponSchema) {}

const hemaRatingsNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((name) => weaponNameKey(name) !== '', 'A name must contain a letter or a digit');

const updateWeaponSchema = z
  .object({
    name: z.string().min(1).max(100).optional(),
    // Deactivate (soft-remove) drops the weapon from pickers without deleting
    // it or its fighter associations.
    active: z.boolean().optional(),
    // Every spelling HEMA Ratings writes this weapon by. The list replaces the old one.
    hemaRatingsNames: z.array(hemaRatingsNameSchema).max(20).optional(),
  })
  .strict();
export class UpdateWeaponDto extends createZodDto(updateWeaponSchema) {}
