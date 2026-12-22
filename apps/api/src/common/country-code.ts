import { z } from 'zod';

/**
 * A country as MyClash stores it: two letters (ISO 3166-1 alpha-2), in capitals. Every door that
 * writes a Fighter's or an Event's country reads it from here.
 *
 * Two letters, not "a country MyClash knows": the list of countries lives in `@myclash/ui`, and a
 * screen shows an unknown pair (`ZZ`) as the pair. What it must never get is `F` or `1!`, on which
 * the name lookup throws (old-code review finding G2).
 */
export const countryCodeSchema = z
  .string()
  .regex(/^[A-Za-z]{2}$/, 'must be two letters, the ISO 3166-1 code of a country')
  .transform((code) => code.toUpperCase());
