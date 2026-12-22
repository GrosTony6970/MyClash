'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { Button, StatusBadge, type StatusSemantic } from '@myclash/ui';
import { useId, useState } from 'react';
import {
  shownFindingOf,
  type ShownFinding,
  type TeamComposition,
  type TeamRuleFinding,
} from '@myclash/types/team-rules';
import { findingLine, VERDICT_WORD } from '../composition-words';
import type { Team } from '../team-form';

/**
 * Each verdict on one of `StatusBadge`'s seven tones (slice 7a, Call 38). Never `live`: it pulses
 * a dot, and a verdict is no live state. Never `archived`: its stone tone reads as "gone".
 */
export const VERDICT_SEMANTIC: Record<TeamComposition['verdict'], StatusSemantic> = {
  breaks: 'danger',
  missing: 'paused',
  incomplete: 'pending',
  meets: 'done',
  accepted: 'ready',
};

/** "Accept as it is" for these findings, then the list read again; resolves once it is answered. */
export type AcceptFindings = (findings: ShownFinding[]) => Promise<void>;

/**
 * The findings "Accept as it is" sends, as the row shows them (Calls 15, 36): the rules the API says
 * may be accepted now, not accepted yet. The API owns which (`acceptable`: a `breaks` or `missing`
 * finding of a kind `acceptableKindsFor` takes); the web never narrows it again.
 */
function findingsToAccept(composition: TeamComposition): ShownFinding[] {
  return composition.findings
    .filter((finding) => finding.acceptable && !finding.accepted)
    .map(shownFindingOf);
}

/**
 * A team's cell in the "Team rules" column (slice 7a T10, Calls 8 and 17): the chip of its verdict,
 * then one line per rule that does not hold, each said once (both rating rules say "no weapon" in
 * the same words); a line the organiser already accepted says so, so the open one stands out.
 * Stored rules that cannot be read are a fact of the Tournament: the panel says it once above the
 * table (Call 10), the row keeps its "Missing data" chip. A finding the API withheld from a reader
 * who may not read a gender (C12) is one line that names no rule. "Accept as it is" when a rule may
 * be accepted and the Event takes writes (`onAccept`; none when read-only).
 */
export function TeamRulesCell({ team, onAccept }: { team: Team; onAccept?: AcceptFindings }) {
  const { t } = useI18n();
  const { composition } = team;
  if (!composition) return null;
  const open = composition.findings.filter((finding) => finding.status !== 'meets');
  const lineOf = (finding: TeamRuleFinding) => {
    const line = findingLine(finding, team.members, t);
    return finding.accepted ? `${line} ${t('organizer.teams.composition.acceptedLine')}` : line;
  };
  const lines = [...new Set(open.map(lineOf))];
  const findings = findingsToAccept(composition);
  return (
    <div className="space-y-1">
      <StatusBadge semantic={VERDICT_SEMANTIC[composition.verdict]} size="sm">
        {t(VERDICT_WORD[composition.verdict])}
      </StatusBadge>
      {lines.map((line) => (
        <p key={line} className="text-xs text-foreground-secondary">
          {line}
        </p>
      ))}
      {composition.withheld && (
        <p className="text-xs text-foreground-secondary">
          {t('organizer.teams.composition.withheld')}
        </p>
      )}
      {onAccept && findings.length > 0 && <AcceptAsItIs findings={findings} onAccept={onAccept} />}
    </div>
  );
}

/** The row's "Accept as it is", one press at a time, its help read with it. */
function AcceptAsItIs(props: { findings: ShownFinding[]; onAccept: AcceptFindings }) {
  const { t } = useI18n();
  const help = useId();
  const [busy, setBusy] = useState(false);
  async function accept() {
    setBusy(true);
    await props.onAccept(props.findings).finally(() => setBusy(false));
  }
  return (
    <div className="space-y-1 pt-1">
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        aria-describedby={help}
        onClick={() => void accept()}
      >
        {t('organizer.teams.composition.accept')}
      </Button>
      <p id={help} className="text-xs text-foreground-secondary">
        {t('organizer.teams.composition.acceptHelp')}
      </p>
    </div>
  );
}
