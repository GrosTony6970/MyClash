'use client';

import { useState } from 'react';
import { Button, Modal } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';

/**
 * A seat moved to another Pool without a drag (UX U29): a tablet and a keyboard have none. A window with
 * one button per Pool, not a list: a closed list answers the first arrow key, and moved the Fighter to the
 * first Pool before the third could be reached.
 */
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
  const [open, setOpen] = useState(false);
  if (pools.length === 0) return null;
  const label = t('organizer.pools.page.moveTo', { name });
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="rounded p-0.5 text-xs text-muted hover:bg-background hover:text-foreground disabled:opacity-30"
      >
        ⇄
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} size="sm" title={label}>
          <div className="flex flex-col gap-2">
            {pools.map((pool) => (
              <Button
                key={pool.id}
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  onMove(pool.id);
                }}
              >
                {pool.name}
              </Button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
