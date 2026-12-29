import { describe, expect, it } from 'vitest';
import { leagueGroupName } from './league-group-name';

describe('leagueGroupName', () => {
  it.each([
    ['longsword', 'Longsword'],
    ['longsword::women-u18', 'Longsword · Women u18'],
    ['sabre::minus-80-kg', 'Sabre · −80 kg'],
    ['men-plus-80', 'Men +80'],
    ['женщины', 'Женщины'],
    ['', ''],
  ])('%s', (key, name) => {
    expect(leagueGroupName(key)).toBe(name);
  });
});
