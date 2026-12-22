/**
 * draft-emails.ts — the addresses of a people draft, kept apart from its actions (slice S6; rulings
 * 1053, 1061). Marie gives Claude 24 fighters, some with an address. The draft waits for her yes
 * with the addresses in a column of their own, `people_emails`: one entry per person of the
 * `add_people` action, in order, null for none. The stored actions say `hasEmail` only, so nothing
 * that answers or words a draft can show an address, and one write wipes them all.
 *
 * The life of an address: split out of the action at the save (`splitDraftEmails`); put back, in
 * memory only, for Apply (`withDraftEmails`); wiped by the write that closes the draft, which sets
 * `people_emails: null` (the claim, the reject and the supersede). The database refuses a closed
 * draft that keeps one (migration 0334).
 */
import { BadRequestException } from '@nestjs/common';
import type { AssistantDraftType } from './dto/organizer-ai-assistant.dto';

type Action = Record<string, unknown>;

/** An address as a people draft stores it, and so as it is looked for (`draft-addresses.ts`). */
export const storedAddress = (address: string): string => address.trim().toLowerCase();

/** One entry per person of the action, in order: their address, or null for none. */
export type PeopleEmails = Array<string | null>;

/** The people of an `add_people` action, or null for an action of another kind. */
export const peopleOf = (action: Action): Action[] | null =>
  action['kind'] === 'add_people' && Array.isArray(action['people'])
    ? (action['people'] as Action[])
    : null;

/**
 * The actions as they are stored, with no address, and the addresses taken out of them: null when
 * no person has one, so the column is empty. Only a draft of one action is ever ready, so one list
 * holds the addresses.
 */
export function splitDraftEmails(actions: readonly Action[]): {
  actions: Action[];
  emails: PeopleEmails | null;
} {
  const emails: PeopleEmails = [];
  const stored = actions.map((action) => {
    const people = peopleOf(action);
    if (!people) return action;
    const without = people.map(({ email, ...person }) => {
      emails.push(typeof email === 'string' ? storedAddress(email) : null);
      return person;
    });
    return { ...action, people: without };
  });
  return { actions: stored, emails: emails.some((email) => email !== null) ? emails : null };
}

/**
 * A draft with its addresses back in its actions, for Apply, in memory: never written, never
 * answered. A draft with none is the draft as it was read.
 */
export function withDraftEmails<
  Draft extends { proposed_actions_json: Action[]; people_emails?: unknown },
>(draft: Draft): Draft {
  const emails = draft.people_emails;
  if (!Array.isArray(emails)) return draft;
  const actions = draft.proposed_actions_json.map((action) => {
    const people = peopleOf(action);
    if (!people) return action;
    const whole = people.map((person, i) =>
      typeof emails[i] === 'string' ? { ...person, email: emails[i] } : person,
    );
    return { ...action, people: whole };
  });
  return { ...draft, proposed_actions_json: actions };
}

const PEOPLE_TYPES: readonly AssistantDraftType[] = [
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
];

/** Does a draft of this type hold people, by name? A drawn round's: who goes on. */
export const isPeopleDraft = (draftType: unknown): boolean =>
  PEOPLE_TYPES.some((type) => type === draftType);

/**
 * The actions of a people draft are never edited (ruling 1061.3, review M2): an edit would give the
 * addresses, which are stored by place, to other people, or name people of another Event. And no
 * edit puts people in a draft of another type: it would store them, addresses and all, in actions
 * that every answer shows.
 */
export function assertActionsEditable(
  draftType: AssistantDraftType,
  edited: readonly Action[],
): void {
  if (isPeopleDraft(draftType) || edited.some((action) => action['kind'] === 'add_people')) {
    throw new BadRequestException(
      'The people of this draft cannot be edited: ask for a new draft.',
    );
  }
}
