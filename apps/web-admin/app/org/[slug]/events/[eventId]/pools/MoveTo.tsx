'use client';

import { useI18n } from '@myclash/next-i18n/client';

/** A seat moved to another Pool without a drag (UX U29): a tablet and a keyboard have none. */
export function MoveTo({
  name,
  pools,
  disabled,
  onMove,
}: {
  name: string;
  /** The other Pools. */
  pools: ReadonlyArray<{ id: string; name: string }>;
  disabled: boolean;
  onMove: (poolId: string) => void;
}) {
  const { t } = useI18n();
  if (pools.length === 0) return null;
  const label = t('organizer.pools.page.moveTo', { name });
  return (
    <select
      aria-label={label}
      title={label}
      value=""
      disabled={disabled}
      onChange={(event) => onMove(event.target.value)}
      className="w-9 cursor-pointer rounded border border-transparent bg-transparent px-0.5 text-xs text-muted hover:border-border hover:text-foreground disabled:opacity-30"
    >
      <option value="" disabled>
        ⇄
      </option>
      {pools.map((pool) => (
        <option key={pool.id} value={pool.id}>
          {pool.name}
        </option>
      ))}
    </select>
  );
}
