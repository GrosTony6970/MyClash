import { describe, expect, it } from 'vitest';
import { saveBody, type TournamentBasics } from './basics-save';

/**
 * The Tournament tab's Save: a team Tournament sends no waitlist cap, and the kind goes only when
 * the form changed it. Its rules (the penalty ruleset, the forfeit rules) are on Match rules.
 */
const FORM: TournamentBasics = {
  entrantKind: 'team',
  teamDefaultSize: 3,
  blindLineUp: true,
  name: 'Team Longsword',
  slug: 'team-longsword',
  weapon: null,
  color: null,
  maxParticipants: 8,
  maxWaitlist: 4,
};

describe('the Tournament tab Save', () => {
  it('of a team Tournament sends no waitlist, and no rules', () => {
    const body = saveBody(FORM, 'team');
    expect(body).not.toHaveProperty('maxWaitlist');
    expect(body).not.toHaveProperty('penaltyRulesetId');
    expect(body).not.toHaveProperty('forfeitRules');
  });

  it('sends the kind only when it differs from the stored one', () => {
    // A stale tab still on "individual" saves a name: the team kind set elsewhere stays.
    expect(saveBody(FORM, 'team')).not.toHaveProperty('entrantKind');
    expect(saveBody(FORM, 'individual')).toHaveProperty('entrantKind', 'team');
    const individual = { ...FORM, entrantKind: 'individual' as const };
    expect(saveBody(individual, 'individual')).not.toHaveProperty('entrantKind');
    expect(saveBody(individual, 'team')).toHaveProperty('entrantKind', 'individual');
  });

  it('sends the blind line-up on a team body only: a hidden field is not sent', () => {
    expect(saveBody(FORM, 'team')).toHaveProperty('blindLineUp', true);
    const individual = { ...FORM, entrantKind: 'individual' as const };
    expect(saveBody(individual, 'team')).not.toHaveProperty('blindLineUp');
  });
});
