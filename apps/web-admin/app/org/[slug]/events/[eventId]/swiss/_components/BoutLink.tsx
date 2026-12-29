'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';

/** A bout's code, a link to its page: where a hit is voided or a result is changed (UX U2). */
export function BoutLink({ matchId, code }: { matchId: string; code: string }) {
  const { slug, eventId } = useParams<{ slug: string; eventId: string }>();
  return (
    <Link
      href={`/org/${slug}/events/${eventId}/matches/${matchId}`}
      className="shrink-0 font-mono text-xs text-accent hover:underline"
    >
      {code}
    </Link>
  );
}
