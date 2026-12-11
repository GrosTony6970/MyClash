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
 *
 * The badge brings its own space before it, so a heading or a row reads "Lyon Blades Withdrawn"
 * and a team still in gets no trailing space. `inFlexGap`: the line is a flex box with a gap, which
 * spaces the badge and does not paint the space; the badge then takes no margin of its own.
 */
export function TeamOutBadge({
  outStatus,
  t,
  inFlexGap = false,
}: {
  outStatus: TeamOutStatus | null | undefined;
  t: Translator;
  inFlexGap?: boolean;
}) {
  const status = teamOutStatusOf(outStatus);
  if (status === null) return null;
  return (
    <>
      {' '}
      <StatusBadge
        semantic="danger"
        surface="light"
        size="sm"
        className={inFlexGap ? 'align-middle' : 'ml-2 align-middle'}
      >
        {t(WORD[status])}
      </StatusBadge>
    </>
  );
}
