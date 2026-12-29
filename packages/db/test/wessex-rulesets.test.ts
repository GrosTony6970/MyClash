/**
 * The catalogue rows of the Wessex League rulesets, and Points Cap's new name (migration 0372).
 * Read from the migrations as one text. The API writes as `service_role`, which 0224's trigger lets
 * through, so a missing row fails no create: only a test that looks for the rows can say so.
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat } from './migration-sql';

const text = flat(allSql());
const insert = /insert into public\.custom_rulesets \(code, version, name, description[^;]*;/.exec(
  text,
)?.[0];

describe('the catalogue rows', () => {
  it.each([
    ['wessex_league', 'wessex league'],
    ['wessex_league_doubles', 'wessex league (doubles penalty)'],
    ['wessex_league_wins', 'wessex league (wins only)'],
  ])('holds %s, named "%s"', (code, name) => {
    expect(insert).toContain(`('${code}', '${name}',`);
  });

  it('are published built-ins, with the targets and the afterblow of TF_v1', () => {
    expect(insert).toContain(
      "'published', '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, false, true, " +
        `'[{name: deep, value: 2}, {name: shallow, value: 1}]'::jsonb, true, 'deductive', 'fixed', 1`,
    );
  });

  it('are written once, whatever the replays', () => {
    expect(insert).toMatch(/on conflict \(code\) do nothing;$/);
  });
});

it('Points Cap is named "Wins only", unless a platform admin named it', () => {
  expect(text).toMatch(
    /update public\.custom_rulesets set name = 'wins only',[^;]* where code = 'generic_pointscap' and is_system and name = 'generic points cap';/,
  );
});
