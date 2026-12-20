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

/** The columns of a people draft that name its people, or quote them (slice S6, review M7). */
const NAMES_PEOPLE = new Set([
  'people_emails',
  'proposed_actions_json',
  'validation_state',
  'error',
  'summary',
]);

/** An organiser's draft of people keeps its type, its dates and what became of it. */
const withoutItsPeople = (row: Row): Row =>
  isPeopleDraft(row['draft_type'])
    ? Object.fromEntries(Object.entries(row).filter(([column]) => !NAMES_PEOPLE.has(column)))
    : row;
