'use client';

import Link from 'next/link';

/** The "+" button at the top of the three ruleset lists of the platform console. */
export function CreateRulesetCta({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground shadow-sm transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
    >
      + {label}
    </Link>
  );
}
