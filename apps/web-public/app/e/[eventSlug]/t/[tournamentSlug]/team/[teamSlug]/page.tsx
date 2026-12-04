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
  PublicTeamPageMember,
  PublicTeamScorers,
} from '@myclash/types/public-team';
import { TeamChip, type Translator } from '@myclash/ui';
import { onPisteLabel } from '@myclash/ui/on-piste';
import { BackLink } from '@/components/BackLink';
import { ShareButton } from '@/components/ShareButton';
import { getServerApiUrl } from '@/lib/api-url';
import { requestLoginHeader } from '@/lib/login-cookie';
import { publicCanOpenTournament } from '@/lib/share-link';
import { WhoScoredTable } from '../../../../_components/WhoScoredTable';
import { readEventOnce } from '../../../../_lib/event-or-not-found';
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
  // Share only what the public can open. The Event is the layout's read, asked again at no cost.
  const eventRead = await readEventOnce(eventSlug);
  const shareable = publicCanOpenTournament(
    eventRead.kind === 'found' ? eventRead.event : null,
    tournament.status,
  );

  return (
    <main className="mx-auto flex max-w-6xl flex-col px-4 py-6 sm:px-6 lg:px-8">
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
        shareable={shareable}
        t={t}
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Section title={t('publicApp.team.membersTitle')}>
          <Members team={team} t={t} />
        </Section>
        <Section title={t('publicApp.team.boutsTitle')}>
          <Bouts bouts={bouts} eventSlug={eventSlug} t={t} />
        </Section>
      </div>

      {/* No table for a team with no names (ruling 723), nor before its first bout. */}
      {scorers && <TeamScorers scorers={scorers} t={t} />}
    </main>
  );
}

/** Who scored over the team's bouts: the totals only (rounds of two bouts are not one round). */
function TeamScorers({ scorers, t }: { scorers: PublicTeamScorers; t: Translator }) {
  return (
    <section className="mt-6 rounded-xl border border-border bg-surface p-4">
      <WhoScoredTable
        caption={t('publicApp.team.whoScored.title')}
        rows={scorers.rows}
        fromCards={scorers.fromCards}
        top={scorers.top}
        t={t}
      />
    </section>
  );
}

/** The logo, the name with its colour, the Tournament, the way to the standings, Share. */
function TeamHeader({
  team,
  tournamentName,
  tournamentHref,
  shareable,
  t,
}: {
  team: PublicTeamOnPage;
  tournamentName: string;
  tournamentHref: string;
  shareable: boolean;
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
        </h1>
        {/* No rank on this page (call 9): no single read gives one. The standings are a tap away. */}
        <p className="mt-0.5 text-sm text-muted">
          {tournamentName} ·{' '}
          <Link href={`${tournamentHref}#standings`} className="underline hover:text-foreground">
            {t('publicApp.team.standingsLink')}
          </Link>
        </p>
      </div>
      {shareable && <ShareButton path={`${tournamentHref}/team/${team.slug}`} />}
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

/**
 * Today's live roster (call 8): each Slot by its number, an empty one as "Fighter 3"
 * (`onPisteLabel`'s words), then the Reserves. A member left the team: she is not here.
 */
function Members({ team, t }: { team: PublicTeamOnPage; t: Translator }) {
  const holders = new Map(
    team.members.flatMap((member) =>
      member.position === null ? [] : [[member.position, member] as const],
    ),
  );
  const numbers = Array.from(
    { length: Math.max(team.size, ...team.members.map((member) => member.position ?? 0)) },
    (_, index) => index + 1,
  );
  const reserves = team.members.filter((member) => member.position === null);
  return (
    <ul className="flex flex-col divide-y divide-border text-sm">
      {numbers.map((position) => {
        const member = holders.get(position);
        return (
          <li key={`slot-${position}`} className="flex items-center gap-3 py-2">
            <span className="w-8 shrink-0 tabular-nums text-muted">{position}</span>
            {member ? (
              <MemberName member={member} t={t} />
            ) : (
              <span className="text-muted">
                {onPisteLabel({ name: null, position, removed: false, teamSlotId: null }, t)}
              </span>
            )}
          </li>
        );
      })}
      {reserves.map((member, index) => (
        <li key={`reserve-${index}`} className="flex items-center gap-3 py-2">
          <span className="w-auto shrink-0 text-xs font-semibold uppercase tracking-wider text-muted">
            {t('publicApp.team.reserve')}
          </span>
          <MemberName member={member} t={t} />
        </li>
      ))}
    </ul>
  );
}

/** The name, linked only where the person's public fighter page answers (call 19). */
function MemberName({ member, t }: { member: PublicTeamPageMember; t: Translator }) {
  return (
    <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
      {member.fighterSlug ? (
        <Link href={`/fighters/${member.fighterSlug}`} className="truncate hover:underline">
          {member.name}
        </Link>
      ) : (
        <span className="truncate">{member.name}</span>
      )}
      {member.captain && (
        <span className="shrink-0 rounded-full border border-border bg-background px-2 py-0.5 text-xs font-semibold text-foreground-secondary">
          {t('publicApp.team.captain')}
        </span>
      )}
    </span>
  );
}

function Bouts({
  bouts,
  eventSlug,
  t,
}: {
  bouts: PublicTeamBout[];
  eventSlug: string;
  t: Translator;
}) {
  if (bouts.length === 0)
    return <p className="text-sm text-muted">{t('publicApp.team.noBouts')}</p>;
  return (
    <ul className="flex flex-col divide-y divide-border text-sm">
      {bouts.map((bout) => (
        <li key={bout.matchId}>
          <Link
            href={`/e/${eventSlug}/match/${bout.matchId}`}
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
              {boutResult(bout, t)}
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
