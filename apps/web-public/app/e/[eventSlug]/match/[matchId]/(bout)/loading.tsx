import { getServerT } from '@myclash/next-i18n/server';
import { Spinner } from '@myclash/ui';
import { OpeningBox } from '@/components/OpeningBox';

/**
 * A bout's page before its content: the box of its scoreboard, at its place, for the tapped live card to
 * grow into, and the spinner. In a folder of its own, so that the bout's screen (`display`) keeps the
 * Event's loading state.
 */
export default async function BoutLoading() {
  const t = await getServerT();
  return (
    <main className="mx-auto max-w-lg px-4 py-6" aria-busy="true">
      {/* The row of the Back link and the Share button. */}
      <div className="mb-4 h-11" />
      <OpeningBox
        kind="bout"
        param="matchId"
        className="h-60 rounded-xl border border-border bg-surface shadow-sm"
      />
      <div className="mt-8 flex justify-center">
        <Spinner size="lg" className="text-muted" label={t('common.loading')} />
      </div>
    </main>
  );
}
