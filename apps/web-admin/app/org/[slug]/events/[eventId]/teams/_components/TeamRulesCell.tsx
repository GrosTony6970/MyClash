'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { StatusBadge, type StatusSemantic } from '@myclash/ui';
import type { TeamComposition } from '@myclash/types/team-rules';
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

/**
 * A team's cell in the "Team rules" column (slice 7a T10, Calls 8 and 17): the chip of its verdict,
 * then one line per rule that does not hold, each said once (both rating rules say "no weapon" in
 * the same words). Stored rules that cannot be read are a fact of the Tournament: the panel says
 * it once above the table (Call 10), the row keeps its "Missing data" chip.
 */
export function TeamRulesCell({ team }: { team: Team }) {
  const { t } = useI18n();
  const { composition } = team;
  if (!composition) return null;
  const open = composition.findings.filter((finding) => finding.status !== 'meets');
  const lines = [...new Set(open.map((finding) => findingLine(finding, team.members, t)))];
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
    </div>
  );
}
