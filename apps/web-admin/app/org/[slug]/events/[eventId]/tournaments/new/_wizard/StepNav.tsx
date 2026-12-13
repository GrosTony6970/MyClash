'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';

/** What the wizard gives every step, and what each one reports back. */
export interface StepProps {
  /** The Event is archived: the server refuses the step's save, so its button is closed. */
  readOnly: boolean;
  /** The step holds edits not saved: the wizard asks before they are lost. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Its save is out: the wizard closes the ways to another step until it is answered. */
  onBusyChange?: (busy: boolean) => void;
}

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
      {onBack ? <BackButton onClick={onBack} disabled={busy} /> : <span />}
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

function BackButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="rounded-md border border-border px-4 py-2 text-sm font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50"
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
