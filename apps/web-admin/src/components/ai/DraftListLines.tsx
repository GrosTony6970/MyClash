import type { ReadableDraftAction } from '@myclash/types';
import type { Translator } from '@myclash/next-i18n/client';
import { isPeopleDraft, PeopleLines, type PeopleDraft } from './PeopleDraftLines';
import { isPoolRoundDraft, PoolRoundLines, type PoolRoundDraft } from './PoolRoundDraftLines';
import { isRefereeDraft, RefereeLines, type RefereeDraft } from './RefereeDraftLines';
import { isTeamDraft, TeamLines, type TeamDraft } from './TeamDraftLines';

/**
 * Claude's drafts said as a sentence and a list: of people (slice S6), of a later pool round (S7), of the
 * referees (S8), of teams (S9).
 */
export type ListDraft = PeopleDraft | PoolRoundDraft | RefereeDraft | TeamDraft;

export const isListDraft = (action: ReadableDraftAction): action is ListDraft =>
  isPeopleDraft(action) ||
  isPoolRoundDraft(action) ||
  isRefereeDraft(action) ||
  isTeamDraft(action);

export function ListLines({ action, t }: { action: ListDraft; t: Translator }) {
  if (isRefereeDraft(action)) return <RefereeLines action={action} />;
  if (isTeamDraft(action)) return <TeamLines action={action} t={t} />;
  return isPeopleDraft(action) ? (
    <PeopleLines action={action} t={t} />
  ) : (
    <PoolRoundLines action={action} t={t} />
  );
}
