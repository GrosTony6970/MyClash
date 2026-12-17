'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';
import { AdminPageHeader, EmptyState, SegmentedTabs, TournamentColorDot } from '@myclash/ui';
import { failureMessage } from '@myclash/api-client';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import { PageAlert, errorOutcome } from '@/components/PageAlert';
import { useTournamentChoice } from '@/hooks/useTournamentChoice';
import { useEventStatus } from '../_hooks/useEventStatus';
import type { TeamTournament } from '../teams/team-form';
import { useTeamTournaments } from '../teams/useTeams';
import { ArmouryPanel } from './_components/ArmouryPanel';

/** A team Tournament's tab: its colour and its name. */
const tabOf = (tour: TeamTournament) => ({
  value: tour.id,
  label: (
    <span className="inline-flex items-center gap-2">
      <TournamentColorDot color={tour.color} size="sm" />
      {tour.name}
    </span>
  ),
});

/**
 * The Armoury of the Event's team Tournaments (spec "An Armoury call"): before a round of bouts,
 * each Fighter rolls for initiative, then for a weapon. One Tournament at a time, picked as the
 * Teams page picks it. A Tournament with no Armoury links to its Team rules tab, where it is
 * switched on.
 */
export default function EventArmouryPage() {
  const { slug, eventId } = useParams<{ slug: string; eventId: string }>();
  const { t } = useI18n();
  const { isReadOnly } = useEventStatus(eventId);
  const { tournaments, failure } = useTeamTournaments(eventId);
  const [chosen, choose] = useTournamentChoice(
    eventId,
    (tournaments ?? []).map((x) => x.id),
  );
  const tournament = tournaments?.find((x) => x.id === chosen) ?? null;
  const refused = failure ? failureMessage(failure, t, t('organizer.tournaments.loadError')) : null;
  return (
    <main className="mx-auto max-w-[110rem] px-6 py-8 lg:px-8">
      <Crumbs slug={slug} eventId={eventId} fallback={t('organizer.shell.nav.eventOverview')} />
      <AdminPageHeader
        title={t('organizer.armoury.page.title')}
        subtitle={t('organizer.armoury.page.subtitle')}
      />
      <PageAlert outcome={refused ? errorOutcome(refused) : null} className="mb-6" />
      {tournaments?.length === 0 && (
        <EmptyState
          title={t('organizer.teams.noTeamTournament')}
          description={t('organizer.teams.noTeamTournamentHint')}
        />
      )}
      {tournaments && tournaments.length > 1 && (
        <SegmentedTabs
          aria-label={t('organizer.armoury.page.tournamentTabs')}
          className="mb-4"
          value={chosen}
          onChange={choose}
          tabs={tournaments.map(tabOf)}
        />
      )}
      {tournament && (
        <TournamentArmoury
          key={tournament.id}
          tournament={tournament}
          rulesTab={`/org/${slug}/events/${eventId}/tournaments/${tournament.id}/settings#team-rules`}
          readOnly={isReadOnly}
        />
      )}
    </main>
  );
}

/** The organisation, then the Event. */
function Crumbs({ slug, eventId, fallback }: { slug: string; eventId: string; fallback: string }) {
  return (
    <div className="mb-4 flex items-center gap-2 text-sm text-muted">
      <OrgCrumb slug={slug} className="hover:text-foreground-secondary" />
      <span>/</span>
      <EventCrumb
        slug={slug}
        eventId={eventId}
        className="hover:text-foreground-secondary"
        fallback={fallback}
      />
    </div>
  );
}

/** The Tournament's calls; with no Armoury, the way to switch it on. */
function TournamentArmoury(props: {
  tournament: TeamTournament;
  rulesTab: string;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  if (props.tournament.armoury === null) {
    return (
      <EmptyState
        title={t('organizer.armoury.page.off')}
        description={t('organizer.armoury.page.offHint')}
        action={
          <Link href={props.rulesTab} className="text-sm font-semibold text-accent underline">
            {t('organizer.armoury.page.offLink')}
          </Link>
        }
      />
    );
  }
  return <ArmouryPanel tournamentId={props.tournament.id} readOnly={props.readOnly} />;
}
