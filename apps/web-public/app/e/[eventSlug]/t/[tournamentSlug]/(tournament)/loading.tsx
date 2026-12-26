import { getServerT } from '@myclash/next-i18n/server';
import { Spinner } from '@myclash/ui';
import { OpeningBox } from '@/components/OpeningBox';

/**
 * A Tournament's page before its content: the block of its title, at its place, for the tapped card to
 * grow into, and the spinner. The card's coloured edge lands on the stripe beside the title. In a folder
 * of its own, so that the pages under it (`stats`, `team`) keep the Event's loading state.
 */
export default async function TournamentLoading() {
  const t = await getServerT();
  return (
    <main className="mx-auto flex max-w-6xl flex-col px-4 py-6" aria-busy="true">
      {/* The Back link. */}
      <div className="mb-4 h-8.5" />
      <OpeningBox kind="tournament" param="tournamentSlug" className="mb-6 h-14 pt-2">
        <div className="h-12 w-1.5 rounded-full bg-border" />
      </OpeningBox>
      <div className="mt-8 flex justify-center">
        <Spinner size="lg" className="text-muted" label={t('common.loading')} />
      </div>
    </main>
  );
}
