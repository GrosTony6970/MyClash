'use client';

import type { DraftReport } from '@myclash/types';
import type { DraftType } from '@/components/ai/assistant-draft';
import { PeopleReportLines } from '@/components/ai/PeopleDraftLines';
import { CrewReportLines } from '@/components/ai/RefereeDraftLines';

interface Props {
  message: string | null;
  /** What the Apply of a people draft did, person by person (slice S6). */
  report: DraftReport | null;
  /** The open draft's type: people added to the Event, or registered in a Tournament. */
  type?: DraftType;
  error: string | null;
}

/** What the last create, Apply or Reject says. */
export function DecisionLines({ message, report, type, error }: Props) {
  return (
    <>
      {message && (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      )}
      {report?.crew ? (
        <CrewReportLines crew={report.crew} />
      ) : (
        report && <PeopleReportLines report={report} type={type} />
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </>
  );
}
