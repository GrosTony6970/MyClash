'use client';

import type { DraftReport } from '@myclash/types';
import { PeopleReportLines } from '@/components/ai/PeopleDraftLines';

interface Props {
  message: string | null;
  /** What the Apply of a people draft did, person by person (slice S6). */
  report: DraftReport | null;
  error: string | null;
}

/** What the last create, Apply or Reject says. */
export function DecisionLines({ message, report, error }: Props) {
  return (
    <>
      {message && (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      )}
      {report && <PeopleReportLines report={report} />}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </>
  );
}
