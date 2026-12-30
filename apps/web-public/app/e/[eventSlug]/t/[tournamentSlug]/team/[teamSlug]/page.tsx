/**
 * A team's public page (team Tournaments, slice 4 plan A6).
 * Route: /e/[eventSlug]/t/[tournamentSlug]/team/[teamSlug]
 *
 * Drawn on the server from one read (`GET events/:e/tournaments/:t/teams/:team`): the members,
 * the bouts with their results, and who scored over them. A small client part draws it again
 * while a bout of the team changes (`TeamPageRefresh`). Search engines are told not to list it
 * (ruling 1248), and it is in no sitemap.
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache, type ReactNode } from 'react';
import { apiRequest, failureDetail } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { resolveServerLocale } from '@myclash/next-i18n/server';
import type {
  PublicTeamBout,
  PublicTeamOnPage,
  PublicTeamPage,
  PublicTeamScorers,
} from '@myclash/types/public-team';
import { isLiveStatus } from '@myclash/types';
import { TeamChip, type Translator } from '@myclash/ui';
import { LiveScore } from '@/components/LiveScore';
import { BackLink } from '@/components/BackLink';
import { ShareButton } from '@/components/ShareButton';
import { getServerApiUrl } from '@/lib/api-url';
import { everyReadCame } from '@/lib/page-reads';
import { WholePage } from '@/components/WholePage';
import { boutPageHref } from '@/lib/bout-page';
import { requestLoginHeader } from '@/lib/login-cookie';
import { publicCanOpenTournament } from '@/lib/share-link';
import { TeamOutBadge } from '../../../../_components/TeamOutBadge';
import { TeamRoster } from '../../../../_components/TeamRoster';
import { WhoScoredTable } from '../../../../_components/WhoScoredTable';
import { readEventOnce } from '../../../../_lib/event-or-not-found';
import { teamPagePath } from '../../../../_components/team-link';
import { TeamPageRefresh } from './TeamPageRefresh';

interface Props {
  params: Promise<{ eventSlug: string; tournamentSlug: string; teamSlug: string }>;
}

type TeamRead =
  { kind: 'ok'; data: PublicTeamPage } | { kind: 'not-found' } | { kind: 'failed'; why: string };

/**
 * The page's one read, tri-state as the Tournament page's: a 404 is "not found", any other
 * failure is a fault, never a missing team. A draft Tournament's team answers a member of its
 * club only, so the read sends the login (ruling 127a). `cache`: the page and its title ask in
 * the same request, and that is one read.
 */
const readTeamPage = cache(
  async (eventSlug: string, tournamentSlug: string, teamSlug: string): Promise<TeamRead> => {
    const result = await apiRequest<PublicTeamPage>(
      getServerApiUrl(),
      `/api/v1/events/${eventSlug}/tournaments/${tournamentSlug}/teams/${teamSlug}`,
      { cache: 'no-store', headers: await requestLoginHeader() },
    );
    if (result.ok) return { kind: 'ok', data: result.data };
    if (result.kind === 'http' && result.status === 404) return { kind: 'not-found' };
    return { kind: 'failed', why: failureDetail(result) ?? result.kind };
  },
);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { eventSlug, tournamentSlug, teamSlug } = await params;
  const t = createTranslator(getMessages(await resolveServerLocale()));
  const read = await readTeamPage(eventSlug, tournamentSlug, teamSlug);
  // Never listed (ruling 1248), found or not. No name to give: the address.
  if (read.kind !== 'ok') return { title: teamSlug, robots: { index: false } };
  const { team, tournament } = read.data;
  return {
    title: team.name,
    description: t('publicApp.team.metaDescription', {
      team: team.name,
      tournament: tournament.name,
    }),
    robots: { index: false },
  };
}

/** Share only what the public can open. The Event is the layout's read, asked again at no cost. */
async function publicCanOpen(eventSlug: string, tournamentStatus: string): Promise<boolean> {
  const read = await readEventOnce(eventSlug);
  return publicCanOpenTournament(read.kind === 'found' ? read.event : null, tournamentStatus);
}

export default async function TeamPage({ params }: Props) {
  const { eventSlug, tournamentSlug, teamSlug } = await params;
  const t = createTranslator(getMessages(await resolveServerLocale()));
  const read = await readTeamPage(eventSlug, tournamentSlug, teamSlug);
  // The site's one "not found": an unknown team, and a draft's team for anyone outside its club.
  if (read.kind === 'not-found') notFound();
  // A fault: the segment's error page offers "Try again" (`../../../../error.tsx`).
  if (read.kind === 'failed')
    throw new Error(`The read of the team "${teamSlug}" failed: ${read.why}`);

  const { tournament, team, bouts, scorers } = read.data;
  const tournamentHref = `/e/${eventSlug}/t/${tournamentSlug}`;
  // The one builder of this page's address: what Share sends, and where a bout's Back returns.
  const teamPath = teamPagePath(eventSlug, tournamentSlug, team.slug);
  const shareable = await publicCanOpen(eventSlug, tournament.status);

  return (
    <main className="mx-auto flex max-w-6xl flex-col px-4 py-6 sm:px-6 lg:px-8">
      {everyReadCame() && <WholePage />}
      <TeamPageRefresh teamId={team.sideId} />
      <BackLink
        href={tournamentHref}
        label={t('publicApp.team.backToTournament', { tournament: tournament.name })}
        className="mb-4"
      />
      <TeamHeader
        team={team}
        tournamentName={tournament.name}
        tournamentHref={tournamentHref}
        sharePath={shareable ? teamPath : null}
        t={t}
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Section title={t('publicApp.team.membersTitle')}>
          <TeamRoster size={team.size} members={team.members} t={t} />
        </Section>
        <Section title={t('publicApp.team.boutsTitle')}>
          <Bouts bouts={bouts} eventSlug={eventSlug} returnTo={teamPath} t={t} />
        </Section>
      </div>

      {/* No table for a team with no names (ruling 723), nor before its first bout. */}
      {scorers && <TeamScorers scorers={scorers} t={t} />}
    </main>
  );
}

/**
 * Who scored over the team's bouts: the totals only (rounds of two bouts are not one round). A
 * section with its heading, as Members and Bouts; the table's caption, the same words, is for a
 * screen reader only.
 */
function TeamScorers({ scorers, t }: { scorers: PublicTeamScorers; t: Translator }) {
  return (
    <div className="mt-6">
      <Section title={t('publicApp.team.whoScored.title')}>
        <WhoScoredTable
          caption={t('publicApp.team.whoScored.title')}
          captionHidden
          rows={scorers.rows}
          fromCards={scorers.fromCards}
          fromCorrections={scorers.fromCorrections}
          top={scorers.top}
          t={t}
        />
      </Section>
    </div>
  );
}

/** The logo, the name with its colour, the Tournament, the way to the standings, Share. */
function TeamHeader({
  team,
  tournamentName,
  tournamentHref,
  sharePath,
  t,
}: {
  team: PublicTeamOnPage;
  tournamentName: string;
  tournamentHref: string;
  /** The page's address, for Share; null where the public cannot open it. */
  sharePath: string | null;
  t: Translator;
}) {
  return (
    <div className="mb-6 flex items-start gap-4">
      {team.logoUrl && (
        // The name is the heading beside it, so the logo is decorative (WAI H2).
        // eslint-disable-next-line @next/next/no-img-element -- a storage link, not a next/image source
        <img
          src={team.logoUrl}
          alt=""
          width={56}
          height={56}
          className="h-14 w-14 rounded-full border border-border bg-background object-contain"
        />
      )}
      <div className="flex-1">
        <h1 className="font-display text-2xl font-bold text-foreground sm:text-3xl">
          <TeamChip colour={team.colour} />
          {team.name}
          <TeamOutBadge outStatus={team.outStatus} t={t} />
        </h1>
        {/* No rank on this page (call 9): no single read gives one. The standings are a tap away. */}
        <p className="mt-0.5 text-sm text-muted">
          {tournamentName} ·{' '}
          <Link href={`${tournamentHref}#standings`} className="underline hover:text-foreground">
            {t('publicApp.team.standingsLink')}
          </Link>
        </p>
      </div>
      {sharePath && <ShareButton path={sharePath} />}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-4">
      <h2 className="mb-3 font-display text-lg font-semibold text-foreground sm:text-xl">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Each bout opens its page, whose Back link returns here (`returnTo`). */
function Bouts({
  bouts,
  eventSlug,
  returnTo,
  t,
}: {
  bouts: PublicTeamBout[];
  eventSlug: string;
  returnTo: string;
  t: Translator;
}) {
  if (bouts.length === 0)
    return <p className="text-sm text-muted">{t('publicApp.team.noBouts')}</p>;
  return (
    <ul className="flex flex-col divide-y divide-border text-sm">
      {bouts.map((bout) => (
        <li key={bout.matchId}>
          <Link
            href={boutPageHref(eventSlug, bout.matchId, returnTo)}
            className="flex items-center justify-between gap-3 py-2 hover:bg-background"
          >
            <span className="min-w-0">
              <span className="block truncate font-medium text-foreground">
                {bout.opponentName === null ? (
                  t('publicApp.team.opponentUnknown')
                ) : (
                  <>
                    <TeamChip colour={bout.opponentColour} />
                    {t('publicApp.team.versus', { opponent: bout.opponentName })}
                  </>
                )}
              </span>
              <span className="block font-mono text-xs text-muted">{bout.roundCode}</span>
            </span>
            <span className="shrink-0 font-semibold tabular-nums text-foreground">
              {bout.outcome === null && isLiveStatus(bout.status) ? (
                <LiveScore>{boutResult(bout, t)}</LiveScore>
              ) : (
                boutResult(bout, t)
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The bout from the team's side: its result from the stored outcome, never from the scores (a
 * forfeit can be won on the lower one). The rounds won on a bout of more than one round, else
 * the points.
 */
function boutResult(bout: PublicTeamBout, t: Translator): string {
  const score =
    bout.ownRoundsWon !== null && bout.opponentRoundsWon !== null
      ? { own: bout.ownRoundsWon, opponent: bout.opponentRoundsWon }
      : { own: bout.ownScore, opponent: bout.opponentScore };
  if (bout.outcome === 'win') return t('publicApp.team.won', score);
  if (bout.outcome === 'loss') return t('publicApp.team.lost', score);
  if (bout.outcome === 'draw') return t('publicApp.team.draw', score);
  if (bout.status === 'running' || bout.status === 'paused') return t('publicApp.team.live', score);
  return t('publicApp.team.upcoming');
}
