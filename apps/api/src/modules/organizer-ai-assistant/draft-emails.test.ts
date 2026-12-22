import { describe, expect, it } from 'vitest';
import { assertActionsEditable, splitDraftEmails, withDraftEmails } from './draft-emails';
import { CLAUDE_DRAFT_TYPES, ORGANIZER_AI_DRAFT_TYPES } from './dto/organizer-ai-assistant.dto';

/**
 * Ruling 1061.1: the addresses of a people draft never enter its stored actions. Marie's draft adds
 * Léa with an address, Tom with none and Paul with one.
 */

const LEA = { givenName: 'Léa', familyName: 'Martin', hasEmail: true };
const TOM = { givenName: 'Tom', familyName: 'Roux' };
const PAUL = { givenName: 'Paul', familyName: 'Petit', hasEmail: true };
const add = (...people: object[]) => ({ kind: 'add_people', people, skipped: [], newClubs: [] });

const WHOLE = [
  add({ ...LEA, email: 'lea@example.com' }, TOM, { ...PAUL, email: 'paul@example.org' }),
];
const STORED = [add(LEA, TOM, PAUL)];
const EMAILS = ['lea@example.com', null, 'paul@example.org'];

describe('splitDraftEmails', () => {
  it('takes each address out of its person, by place, and leaves the given actions as they are', () => {
    const given = structuredClone(WHOLE);
    expect(splitDraftEmails(given)).toEqual({ actions: STORED, emails: EMAILS });
    expect(given).toEqual(WHOLE);
  });

  // The form an erasure and the export look for (`draft-addresses.ts`).
  it('stores an address trimmed, in lower case', () => {
    const given = [add({ ...LEA, email: ' Lea@Example.com ' })];
    expect(splitDraftEmails(given).emails).toEqual(['lea@example.com']);
  });

  it('answers null, not a list of nulls, when nobody has an address', () => {
    expect(splitDraftEmails([add(TOM)])).toEqual({ actions: [add(TOM)], emails: null });
  });

  it('leaves an action of another kind alone, whatever it holds', () => {
    const pools = { kind: 'generate_pools', people: [{ email: 'lea@example.com' }] };
    expect(splitDraftEmails([pools])).toEqual({ actions: [pools], emails: null });
  });
});

describe('withDraftEmails', () => {
  it('gives each person their own address back, in a copy: the draft as read keeps none', () => {
    const draft = { id: 'draft-1', proposed_actions_json: STORED, people_emails: EMAILS };
    expect(withDraftEmails(draft)).toEqual({ ...draft, proposed_actions_json: WHOLE });
    expect(draft.proposed_actions_json).toEqual(STORED);
    expect(JSON.stringify(STORED)).not.toContain('@');
  });

  it('answers a draft with no address as it was read', () => {
    const draft = { proposed_actions_json: [add(TOM)], people_emails: null };
    expect(withDraftEmails(draft)).toBe(draft);
  });
});

describe('assertActionsEditable', () => {
  it('refuses each people type, and no other', () => {
    const refused = [...ORGANIZER_AI_DRAFT_TYPES, ...CLAUDE_DRAFT_TYPES].filter((type) => {
      try {
        assertActionsEditable(type, [{ kind: 'create_tournament' }]);
        return false;
      } catch {
        return true;
      }
    });
    expect(refused).toEqual([
      'people_add',
      'registrations_add',
      'registrations_remove',
      'pool_round_draw',
      'referee_roster',
      'pool_crew',
      'referee_auto_assign',
      'referee_lock',
      'teams_save',
      'team_delete',
      'team_draw',
    ]);
  });
});
