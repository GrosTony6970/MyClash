import type { ReactNode } from 'react';
import { FoilMark } from '@myclash/ui';

/** The design-system page's frames: a section, a specimen card, a colour swatch. */

export function Section({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mt-16 border-t border-border pt-10 first:mt-0 first:border-t-0 first:pt-0">
      <div className="mb-6 flex items-center gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">{eyebrow}</p>
        <FoilMark className="text-muted" width={32} />
      </div>
      <h2 className="mb-6 font-display font-semibold text-lg sm:text-xl tracking-tight text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function Specimen({
  label,
  usage,
  sample,
}: {
  label: string;
  usage: string;
  sample: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface p-5">
      <p className="font-mono text-[11px] uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-xs text-muted">{usage}</p>
      <div className="mt-4">{sample}</div>
    </div>
  );
}

export function Swatch({
  name,
  hex,
  className,
  caption,
}: {
  name: string;
  hex: string;
  className: string;
  caption: string;
}) {
  return (
    <div>
      <div className={`h-20 w-full rounded-md ${className}`} />
      <p className="mt-2 font-mono text-[11px] text-foreground-secondary">{name}</p>
      <p className="font-mono text-[10px] text-muted">{hex}</p>
      <p className="mt-0.5 text-xs text-muted">{caption}</p>
    </div>
  );
}
