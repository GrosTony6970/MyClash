import Link from 'next/link';
import { getServerT } from '@myclash/next-i18n/server';
import { titled } from '@/lib/page-metadata';
import { readOrNone } from '@/lib/public-read';

export const generateMetadata = titled('publicApp.titles.leagues');

// No address of its own to make it dynamic, so the build drew it once, with no API to answer: an empty
// list for everybody, then, since a failed read throws, a build that stops.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface League {
  id: string;
  slug: string;
  name: string;
  season_year: number;
  description: string | null;
}

export default async function PublicLeaguesPage() {
  const t = await getServerT();
  const leagues = (await readOrNone<League[]>('/api/v1/leagues')) ?? [];

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-7">
        <h1 className="font-display font-bold text-2xl sm:text-3xl text-foreground">
          {t('publicApp.leagues.indexTitle')}
        </h1>
        <p className="text-sm text-muted mt-1">{t('publicApp.leagues.indexDescription')}</p>
      </div>

      <div className="grid gap-4">
        {leagues.map((league) => (
          <Link
            key={league.id}
            href={`/leagues/${league.slug}`}
            className="rounded-lg border border-border bg-surface p-5 hover:border-accent"
          >
            <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
              {league.name}
            </h2>
            <p className="text-sm text-muted mt-1">{league.season_year}</p>
            {league.description && (
              <p className="text-sm text-foreground-secondary mt-3 leading-6">
                {league.description}
              </p>
            )}
          </Link>
        ))}
      </div>

      {leagues.length === 0 && (
        <p className="text-sm text-muted">{t('publicApp.leagues.emptyList')}</p>
      )}
    </main>
  );
}
