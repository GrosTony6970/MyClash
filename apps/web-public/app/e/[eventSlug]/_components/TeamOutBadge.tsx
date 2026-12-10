import { teamOutStatusOf, type TeamOutStatus } from '@myclash/types/team-out';
import { StatusBadge, type Translator } from '@myclash/ui';

/** Literal keys: the i18n reverse sweep resolves a dotted string literal only. */
const WORD: Record<TeamOutStatus, string> = {
  withdrawn: 'publicApp.team.out.withdrawn',
  disqualified: 'publicApp.team.out.disqualified',
};

/**
 * The mark of a team out of its Tournament on the public pages (rulings 1341, 1343; Calls 93,
 * 94): the team stays listed, marked. No hook, so a server page and a client table both draw it,
 * each with its own translator. Nothing for a team still in. The field is read through
 * `teamOutStatusOf`: an answer with no `outStatus` (an API older than the page) or a word this page
 * does not know draws no badge, never a crash of the whole page.
 */
export function TeamOutBadge({
  outStatus,
  t,
}: {
  outStatus: TeamOutStatus | null | undefined;
  t: Translator;
}) {
  const status = teamOutStatusOf(outStatus);
  if (status === null) return null;
  return (
    <StatusBadge semantic="danger" surface="light" size="sm" className="ml-2 align-middle">
      {t(WORD[status])}
    </StatusBadge>
  );
}
