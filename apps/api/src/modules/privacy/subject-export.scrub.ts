/**
 * subject-export.scrub.ts — what the personal export leaves out of rows that are the subject's and
 * hold other people's data. Art. 15(4): the right to a copy must not adversely affect the rights of
 * others.
 */
import { isPeopleDraft } from '../organizer-ai-assistant/draft-emails';
import { scrubPii } from './erasure-redaction';

type Row = Record<string, unknown>;

/** The rows of one table, as the export may hand them over. */
export function scrubExported(table: string, rows: Row[]): Row[] {
  if (table === 'audit_log') return scrubRows(rows);
  if (table === 'organizer_ai_assistant_drafts') return rows.map(withoutItsPeople);
  return rows;
}

/**
 * Scrub personal fields out of exported audit payloads.
 *
 * These rows are the actions the SUBJECT took, but an organiser's payload can
 * embed a third party's contact details — the whole roster row they edited.
 * The action, entity and timestamp survive, so the subject still gets a
 * complete record of what they did.
 */
export function scrubRows(rows: Row[]): Row[] {
  return rows.map((row) =>
    row['payload_json'] === null || row['payload_json'] === undefined
      ? row
      : { ...row, payload_json: scrubPii(row['payload_json'], 0) },
  );
}

/**
 * What an organiser's draft of people keeps (slice S6, review M7): its type, its dates and what became
 * of it. A list of what stays, so a new column of the table is left out until it is named. Left out
 * for naming or quoting its people: `people_emails`, `proposed_actions_json`, `validation_state`,
 * `error`, `summary`, and `prompt`, which the save fills with the summary when there is one.
 */
const KEPT_OF_PEOPLE_DRAFT = new Set([
  'id',
  'event_id',
  'tournament_id',
  'actor_user_id',
  'draft_type',
  'source',
  'conversation_id',
  'ai_usage_feature',
  'status',
  'applied_at',
  'applied_by_user_id',
  'rejected_at',
  'rejected_by_user_id',
  'created_at',
  'updated_at',
]);

const withoutItsPeople = (row: Row): Row =>
  isPeopleDraft(row['draft_type'])
    ? Object.fromEntries(Object.entries(row).filter(([column]) => KEPT_OF_PEOPLE_DRAFT.has(column)))
    : row;
