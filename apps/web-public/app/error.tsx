'use client';

import { RouteErrorCard, type RouteErrorProps } from '@/components/RouteErrorCard';

/** Error page of every public page with no closer one (a Club, a League, an organiser): the shared card. */
export default function PublicError(props: RouteErrorProps) {
  return <RouteErrorCard {...props} />;
}
