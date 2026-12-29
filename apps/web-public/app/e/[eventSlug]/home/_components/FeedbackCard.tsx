import Link from 'next/link';

/** The Event home's door to the feedback form, once the Event is over. Nothing else leads to it. */
export function FeedbackCard({
  eventSlug,
  status,
  tr,
}: {
  eventSlug: string;
  status: string;
  tr: (key: string) => string;
}) {
  if (status !== 'completed') return null;
  return (
    <section>
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
        {tr('publicApp.eventFeedback.title')}
      </h2>
      <Link
        href={`/e/${eventSlug}/feedback`}
        className="group block max-w-sm rounded-xl border border-border bg-surface p-5 shadow-sm transition-colors hover:border-accent focus:outline-none focus:ring-2 focus:ring-accent/40"
      >
        <p className="text-xs font-semibold text-accent group-hover:text-accent-hover">
          {tr('publicApp.eventFeedback.cardLine')}
        </p>
      </Link>
    </section>
  );
}
