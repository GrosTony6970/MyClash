import type { ReadableDraftAction, ReadableRosterDraft } from '@myclash/types';
import type { Translator } from '@myclash/next-i18n/client';
import { isPeopleDraft, PeopleLines, type PeopleDraft } from './PeopleDraftLines';
import { isPoolRoundDraft, PoolRoundLines, type PoolRoundDraft } from './PoolRoundDraftLines';
import { RosterLines } from './RefereeDraftLines';

/**
 * Claude's drafts said as a sentence and a list: of people (slice S6), of a later pool round (S7), of the
 * referees (S8).
 */
export type ListDraft = PeopleDraft | PoolRoundDraft | ReadableRosterDraft;

export const isListDraft = (action: ReadableDraftAction): action is ListDraft =>
  isPeopleDraft(action) || isPoolRoundDraft(action) || action.kind === 'update_referees';

export function ListLines({ action, t }: { action: ListDraft; t: Translator }) {
  if (action.kind === 'update_referees') return <RosterLines action={action} />;
  return isPeopleDraft(action) ? (
    <PeopleLines action={action} t={t} />
  ) : (
    <PoolRoundLines action={action} t={t} />
  );
}
