'use client';

import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { OpensInto, type OpeningKind } from './OpensInto';

/**
 * The top block of a page that is still loading: a tapped card grows into it, and the page's own block
 * then takes its place, still. A `loading.tsx` is given no params, so the id is read from the address.
 */
export function OpeningBox({
  kind,
  param,
  className,
  children,
}: {
  kind: OpeningKind;
  /** The folder's name of the id: `matchId`. */
  param: string;
  className: string;
  children?: ReactNode;
}) {
  const id = useParams<Record<string, string>>()[param] ?? '';
  return (
    <OpensInto kind={kind} id={id}>
      <div className={className}>{children}</div>
    </OpensInto>
  );
}
