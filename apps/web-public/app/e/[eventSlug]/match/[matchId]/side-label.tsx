import { TeamChip } from '@myclash/ui';
import { sideName, teamPagePath } from '../../t/[tournamentSlug]/team-link';
import type { MatchSummary } from './match-row';

/**
 * The address of a side's team page (slice 4 plan, A8): none for a Fighter's side, and none from
 * an older API whose summary carries no slug (deploy skew), so the name stays text.
 */
export function teamHref(
  eventSlug: string,
  summary: MatchSummary,
  side: 'red' | 'blue',
): string | undefined {
  const team = side === 'red' ? summary.redTeamSlug : summary.blueTeamSlug;
  if (!team || !summary.tournamentSlug) return undefined;
  return teamPagePath(eventSlug, summary.tournamentSlug, team);
}

/**
 * One side under its score: a team's logo, then the name with its chip, then a Fighter's club.
 * The logo sits where the TV puts a Fighter's photo (call 6). It is decorative (`alt=""`): the
 * team's name is the text right under it, and a screen reader would read it twice (WAI H2). This
 * page shows no Fighter photo, so a side with no logo shows the name alone. A team's line says
 * who is on the piste (`onPiste`). A team's name links to its page (`href`).
 */
export function SideLabel({
  name,
  href,
  club,
  colour,
  logoUrl,
  onPiste,
}: {
  name: string;
  href: string | undefined;
  club: string | null;
  colour: string | null;
  logoUrl: string | null;
  onPiste: string | null;
}) {
  return (
    <>
      {logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- a storage link, not a next/image source
        <img
          src={logoUrl}
          alt=""
          width={48}
          height={48}
          className="h-12 w-12 rounded-full border border-border bg-background object-contain"
        />
      )}
      <span className="text-sm font-semibold text-foreground">
        <TeamChip colour={colour} />
        {sideName(name, href)}
      </span>
      {onPiste && (
        <span data-testid="on-piste" className="text-xs font-medium text-foreground">
          {onPiste}
        </span>
      )}
      {club && <span className="text-xs text-muted">{club}</span>}
    </>
  );
}
