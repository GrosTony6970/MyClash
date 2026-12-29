import type * as React from 'react';

export interface AuthStep {
  title: string;
  /** One short line under the title. */
  detail: string;
}

export interface AuthStepsProps {
  steps: ReadonlyArray<AuthStep>;
  /** The step the reader is on, from 1. */
  current: number;
  /** Said to a screen reader after a finished step: the tick alone says nothing. */
  doneLabel: string;
}

const MARK =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-sm font-bold';

/**
 * The steps of a sign-up, on the hero half of `AuthPanel` (its `heroDetail`): what makes
 * "Create account" look unlike "Sign in". The step in hand wears the strong ink, not the accent,
 * which the tab and the button already spend.
 */
export function AuthSteps({ steps, current, doneLabel }: AuthStepsProps): React.JSX.Element {
  return (
    <ol>
      {steps.map((step, index) => {
        const number = index + 1;
        const done = number < current;
        const now = number === current;
        const last = number === steps.length;
        return (
          <li key={step.title} aria-current={now ? 'step' : undefined} className="flex gap-3.5">
            <div aria-hidden="true" className="flex flex-col items-center gap-1">
              <span
                className={`${MARK} ${
                  now
                    ? 'border-strong bg-strong text-strong-foreground'
                    : 'border-muted text-foreground-secondary'
                }`}
              >
                {done ? '✓' : number}
              </span>
              {!last && <span className="w-px flex-1 bg-border" />}
            </div>
            <div className={last ? '' : 'pb-5'}>
              <p
                className={`leading-8 ${
                  now ? 'font-bold text-foreground' : 'font-semibold text-foreground-secondary'
                }`}
              >
                {step.title}
                {done && <span className="sr-only"> ({doneLabel})</span>}
              </p>
              <p className="text-sm text-foreground-secondary">{step.detail}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export interface AuthStepBarProps {
  total: number;
  /** The step the reader is on, from 1. */
  current: number;
}

/**
 * The same steps as a thin bar above the form. On a phone the hero half is hidden, so this is
 * what says "sign-up" there. Decorative: the sentence under it names the step.
 */
export function AuthStepBar({ total, current }: AuthStepBarProps): React.JSX.Element {
  return (
    <div aria-hidden="true" className="flex gap-1.5">
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={`h-1 flex-1 rounded-full ${index < current ? 'bg-strong' : 'bg-border'}`}
        />
      ))}
    </div>
  );
}
