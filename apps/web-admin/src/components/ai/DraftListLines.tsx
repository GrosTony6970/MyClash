import type { ReadableDraftAction } from '@myclash/types';
import type { Translator } from '@myclash/next-i18n/client';
import { isPeopleDraft, PeopleLines, type PeopleDraft } from './PeopleDraftLines';
import { isPoolRoundDraft, PoolRoundLines, type PoolRoundDraft } from './PoolRoundDraftLines';

/** Claude's drafts said as a sentence and a list: of people (slice S6), of a later pool round (S7). */
export type ListDraft = PeopleDraft | PoolRoundDraft;

export const isListDraft = (action: ReadableDraftAction): action is ListDraft =>
  isPeopleDraft(action) || isPoolRoundDraft(action);

export function ListLines({ action, t }: { action: ListDraft; t: Translator }) {
  return isPeopleDraft(action) ? (
    <PeopleLines action={action} t={t} />
  ) : (
    <PoolRoundLines action={action} t={t} />
  );
}
