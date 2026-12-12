'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';

/** A wizard step's way back and way on. `children` sits between them. */
export function StepNav({
  onBack,
  onNext,
  nextLabel,
  nextTestId,
  busy,
  held = false,
  readOnly,
  children,
}: {
  /** None on the first step. */
  onBack?: () => void;
  onNext: () => void;
  nextLabel: string;
  nextTestId?: string;
  /** A save is out: the button says so, and takes no second click. */
  busy: boolean;
  /** The form cannot be saved yet; it says why in place. */
  held?: boolean;
  /** The Event is archived: the server refuses the step's save, so its button is closed. */
  readOnly: boolean;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-6 flex items-center justify-between gap-3">
      {onBack ? <BackButton onClick={onBack} /> : <span />}
      {children}
      <button
        type="button"
        onClick={onNext}
        data-testid={nextTestId}
        disabled={busy || held || readOnly}
        title={readOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
      >
        {busy ? t('common.saving') : nextLabel}
      </button>
    </div>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md border border-border px-4 py-2 text-sm font-semibold text-foreground-secondary hover:bg-background"
    >
      {t('actions.back')}
    </button>
  );
}

/** A step's title, the name of the settings tab that holds the same fields. */
export function StepTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">{children}</h2>
  );
}
