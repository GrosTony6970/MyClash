import { describe, expect, it } from 'vitest';
import { drawnTeamName, drawnTeamNumber } from './drawn-team-name';

/** The name a Team draw stores, in the organiser's language (ruling 1425). */
describe('drawnTeamName', () => {
  it('names a team in the language of the organiser who drew it', () => {
    expect(drawnTeamName('en', 3)).toBe('Team 3');
    expect(drawnTeamName('fr', 3)).toBe('Équipe 3');
  });
});

describe('drawnTeamNumber', () => {
  it('reads the number of a name a draw makes, in every language, whatever the case', () => {
    expect(drawnTeamNumber('Team 4')).toBe(4);
    expect(drawnTeamNumber('team 12')).toBe(12);
    expect(drawnTeamNumber('  Équipe 7 ')).toBe(7);
    expect(drawnTeamNumber('ÉQUIPE 9')).toBe(9);
    expect(drawnTeamNumber('équipe 2')).toBe(2);
  });

  it('reads 0 for a name no draw makes', () => {
    expect(drawnTeamNumber('Lyon A')).toBe(0);
    expect(drawnTeamNumber('Team')).toBe(0);
    expect(drawnTeamNumber('Team 3b')).toBe(0);
    expect(drawnTeamNumber('My Team 3')).toBe(0);
    expect(drawnTeamNumber('Équipe -1')).toBe(0);
  });
});
