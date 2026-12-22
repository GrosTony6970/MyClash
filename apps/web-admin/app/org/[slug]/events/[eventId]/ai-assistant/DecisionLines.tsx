'use client';

import type { DraftReport } from '@myclash/types';
import type { DraftType } from '@/components/ai/assistant-draft';
import { PeopleReportLines } from '@/components/ai/PeopleDraftLines';
import { CrewReportLines } from '@/components/ai/RefereeDraftLines';
import { LockReportLines } from '@/components/ai/RefereePlanDraftLines';
import { TeamDrawReportLines, TeamRatingsReportLines } from '@/components/ai/TeamReportLines';

interface Props {
  message: string | null;
  /** What the Apply of a people draft did, person by person (slice S6). */
  report: DraftReport | null;
  /** The open draft's type: people added to the Event, or registered in a Tournament. */
  type?: DraftType;
  error: string | null;
}

/** What an Apply reports: the places of a Pool, a lock of the referees, drawn teams, their ratings, or a list of people. */
function ReportLines({ report, type }: { report: DraftReport; type?: DraftType }) {
  if (report.crew) return <CrewReportLines crew={report.crew} />;
  if (report.lock) return <LockReportLines lock={report.lock} />;
  if (report.teams) return <TeamDrawReportLines draw={report.teams} />;
  if (report.ratings) return <TeamRatingsReportLines ratings={report.ratings} />;
  return <PeopleReportLines report={report} type={type} />;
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
      {report && <ReportLines report={report} type={type} />}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </>
  );
}
