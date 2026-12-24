'use client';

import { useEffect, useState } from 'react';
import { Button } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { askedPage, heldEvents, type HeldEvent } from '@/lib/held-events';

/**
 * What a reader sees in place of a page that did not come: why, Retry, and the pages this phone can open
 * all the same, the Event he asked for first.
 *
 * The phone is read after the first draw: this page was drawn before anybody asked for it, for no address
 * in particular. Every link here is a plain one, never Next's `Link`: the page stands under the asked
 * address, and an in-app move to that same address would draw it again.
 */
export function NoNetwork() {
  const { t } = useI18n();
  const [live, setLive] = useState(false);
  const [events, setEvents] = useState<HeldEvent[]>([]);

  useEffect(() => {
    void heldEvents().then((held) => {
      const asked = askedPage(window.location.pathname);
      setLive(asked.live);
      const isAsked = (event: HeldEvent) => event.slug === asked.eventSlug;
      setEvents([...held.filter(isAsked), ...held.filter((event) => !isAsked(event))]);
    });
  }, []);

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-lg px-4 py-12">
      <h1 className="font-display text-2xl font-bold text-foreground sm:text-3xl">
        {t('publicApp.noNetwork.title')}
      </h1>
      <p className="mt-2 text-sm text-foreground-secondary">
        {t(live ? 'publicApp.noNetwork.live' : 'publicApp.noNetwork.body')}
      </p>
      <Button className="mt-4 min-h-11" onClick={() => window.location.reload()}>
        {t('publicApp.noNetwork.retry')}
      </Button>

      {events.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-semibold text-foreground">
            {t('publicApp.noNetwork.onThisPhone')}
          </h2>
          <ul>
            {events.map((event) => (
              <HeldEventLinks key={event.slug} event={event} />
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

function HeldEventLinks({ event }: { event: HeldEvent }) {
  const { t } = useI18n();
  const name = event.name ?? event.slug;
  const doors = [
    { href: event.passHref, label: t('publicApp.noNetwork.pass') },
    { href: event.scheduleHref, label: t('publicApp.noNetwork.schedule') },
    { href: event.eventHref, label: t('publicApp.titles.meEvent') },
  ];
  return (
    <li className="mt-3">
      <p className="break-words text-sm text-foreground-secondary">{name}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {doors.map(
          ({ href, label }) =>
            href && (
              <Button key={href} asChild variant="outline" className="min-h-11">
                {/* With the Event: a list of links read aloud would say "My pass" for each one. */}
                <a href={href} aria-label={`${label}, ${name}`}>
                  {label}
                </a>
              </Button>
            ),
        )}
      </div>
    </li>
  );
}
