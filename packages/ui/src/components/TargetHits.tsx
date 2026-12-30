import type { Translator } from '../types/translator';

/** Clean hits on one named target, and the Fighters who landed the most. */
export type TargetHitsRow = {
  /** The name the club gave it: shown as written, never translated. */
  target: string;
  cleanHits: number;
  hunters: ReadonlyArray<{ personId: string; name: string; cleanHits: number }>;
};

/**
 * The clean hits by target: a row per target, the most hit first, with its share of the hits that
 * name one and the Fighters who hit it most. The organiser's Event statistics and the public
 * Tournament statistics both draw it; the card and heading around it belong to the caller, who
 * draws none when no hit names a target.
 */
export function TargetHits({ rows, t }: { rows: readonly TargetHitsRow[]; t: Translator }) {
  const total = rows.reduce((sum, row) => sum + row.cleanHits, 0);
  return (
    <ul className="space-y-3">
      {rows.map((row) => {
        const share = `${Math.round((row.cleanHits / total) * 100)}%`;
        return (
          <li key={row.target}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-medium text-foreground">{row.target}</span>
              <span className="shrink-0 font-mono text-xs text-muted">
                {row.cleanHits} · {share}
              </span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-border">
              <div className="h-full bg-chart-1" style={{ width: share }} />
            </div>
            <p className="mt-1 text-xs text-muted">
              {t('common.targetHits.most', {
                names: row.hunters.map((h) => `${h.name} (${h.cleanHits})`).join(', '),
              })}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
