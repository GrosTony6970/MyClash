import Link from 'next/link';

/** The row of pills between the pages of one subject (rulesets, compensation). */
export function PillNav<K extends string>({
  label,
  active,
  tabs,
}: {
  /** Says what the row moves between, for a screen reader. */
  label: string;
  active: K;
  tabs: ReadonlyArray<{ key: K; href: string; label: string }>;
}) {
  return (
    <nav
      aria-label={label}
      className="mb-6 flex gap-1 rounded-lg border border-border bg-background p-1 text-sm"
    >
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            className={
              isActive
                ? 'rounded-md bg-surface px-4 py-1.5 font-semibold text-foreground shadow-sm'
                : 'rounded-md px-4 py-1.5 font-medium text-muted hover:text-foreground-secondary'
            }
            aria-current={isActive ? 'page' : undefined}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
