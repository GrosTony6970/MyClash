'use client';

import { useSyncExternalStore } from 'react';
import { Button } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { askedPage, heldEvents, type HeldEvent } from '@/lib/held-events';

/** What only the browser knows, as one text: a store must answer the same value for the same state. */
const readPhone = (): string =>
  JSON.stringify({ asked: askedPage(window.location.pathname), held: heldEvents() });
const noChange = () => () => undefined;
/** The server's first words, and the browser's: the page was drawn before anybody asked for it. */
const nothingYet = (): string => JSON.stringify({ asked: askedPage('/'), held: [] });

/**
 * What a reader sees in place of a page that did not come: why, Retry, and the way to the pass and the
 * schedule this phone holds. First those of the Event he asked for, held or not, then the others.
 *
 * Every link here is a plain one, never Next's `Link`: this page stands under the asked address, and an
 * in-app move to that same address would draw it again.
 */
export function NoNetwork() {
  const { t } = useI18n();
  const { asked, held } = JSON.parse(useSyncExternalStore(noChange, readPhone, nothingYet)) as {
    asked: ReturnType<typeof askedPage>;
    held: HeldEvent[];
  };
  const others = held.filter((event) => event.slug !== asked.eventSlug);
  const here = held.find((event) => event.slug === asked.eventSlug);

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-lg px-4 py-12">
      <h1 className="font-display text-2xl font-bold text-foreground sm:text-3xl">
        {t('publicApp.noNetwork.title')}
      </h1>
      <p className="mt-2 text-sm text-foreground-secondary">
        {t(asked.live ? 'publicApp.noNetwork.live' : 'publicApp.noNetwork.body')}
      </p>
      <Button className="mt-4 min-h-11" onClick={() => window.location.reload()}>
        {t('publicApp.noNetwork.retry')}
      </Button>

      {asked.eventSlug && (
        <Links
          event={asked.eventSlug}
          passHref={`/e/${asked.eventSlug}/pass`}
          scheduleHref={here?.scheduleHref ?? asked.scheduleHref}
        />
      )}
      {others.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-semibold text-foreground">
            {t('publicApp.noNetwork.onThisPhone')}
          </h2>
          <ul>
            {others.map((event) => (
              <li key={event.slug} className="mt-3">
                <p className="break-words text-sm text-foreground-secondary">{event.slug}</p>
                <Links
                  event={event.slug}
                  passHref={event.pass ? `/e/${event.slug}/pass` : null}
                  scheduleHref={event.scheduleHref}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

function Links({
  event,
  passHref,
  scheduleHref,
}: {
  /** Whose pages these are: a list of links read aloud would say "My pass" for every Event. */
  event: string;
  passHref: string | null;
  scheduleHref: string | null;
}) {
  const { t } = useI18n();
  const doors = [
    { href: passHref, label: t('publicApp.noNetwork.pass') },
    { href: scheduleHref, label: t('publicApp.noNetwork.schedule') },
  ];
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {doors.map(
        ({ href, label }) =>
          href && (
            <Button key={href} asChild variant="outline" className="min-h-11">
              <a href={href} aria-label={`${label}, ${event}`}>
                {label}
              </a>
            </Button>
          ),
      )}
    </div>
  );
}
