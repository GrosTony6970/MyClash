import { describe, expect, it } from 'vitest';
import type { TournamentFieldsValue } from './TournamentFields';
import { NEW_TOURNAMENT, tournamentCreateBody, tournamentSaveBody } from './tournament-form';

/**
 * What the wizard's first step and the settings Tournament tab send: a team Tournament sends no
 * waitlist cap, the kind goes only when the form changed it, and no rule goes with either.
 */
const FORM: TournamentFieldsValue = {
  entrantKind: 'team',
  teamDefaultSize: 3,
  blindLineUp: true,
  name: ' Team Longsword ',
  slug: 'team-longsword',
  weapon: null,
  color: null,
  maxParticipants: 8,
  maxWaitlist: 4,
};
const INDIVIDUAL = { ...FORM, entrantKind: 'individual' as const };

describe('the save of a Tournament', () => {
  it('of a team sends no waitlist, and a null clears', () => {
    expect(tournamentSaveBody(FORM, 'team')).toEqual({
      name: 'Team Longsword',
      weapon: null,
      color: null,
      maxParticipants: 8,
      teamDefaultSize: 3,
      blindLineUp: true,
    });
  });

  it('sends the kind only when it differs from the stored one', () => {
    // A stale tab still on "individual" saves a name: the team kind set elsewhere stays.
    expect(tournamentSaveBody(FORM, 'team')).not.toHaveProperty('entrantKind');
    expect(tournamentSaveBody(FORM, 'individual')).toHaveProperty('entrantKind', 'team');
    expect(tournamentSaveBody(INDIVIDUAL, 'individual')).not.toHaveProperty('entrantKind');
    expect(tournamentSaveBody(INDIVIDUAL, 'team')).toHaveProperty('entrantKind', 'individual');
  });

  it('sends the blind line-up on a team body only: a hidden field is not sent', () => {
    expect(tournamentSaveBody(INDIVIDUAL, 'team')).not.toHaveProperty('blindLineUp');
  });
});

describe('the wizard’s create', () => {
  it('sends what is set, the step, and neither a ruleset nor a penalty list (decisions 20, 21)', () => {
    expect(tournamentCreateBody({ ...NEW_TOURNAMENT, name: 'Sabre' }, 'sabre')).toEqual({
      name: 'Sabre',
      slug: 'sabre',
      wizardStep: 1,
    });
  });

  it('of a team sends its kind and its fields, and no waitlist', () => {
    expect(tournamentCreateBody({ ...FORM, color: 'teal' }, 'team-longsword')).toEqual({
      name: 'Team Longsword',
      slug: 'team-longsword',
      color: 'teal',
      maxParticipants: 8,
      wizardStep: 1,
      entrantKind: 'team',
      teamDefaultSize: 3,
      blindLineUp: true,
    });
  });
});
