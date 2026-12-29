'use client';

import { Avatar, AuthStepBar, AuthSteps } from '@myclash/ui';
import type { Translate } from './signin-forms';
import { ORG_ADDRESS_PREFIX } from './signup-forms';

/** The account, the organization, and the mail that proves the address. */
export type SignupStep = 1 | 2 | 3;

/**
 * The hero half of the panel while an account is made: the steps, then a card of the
 * organization that fills in as its name is typed.
 */
export function SignupSide({
  t,
  current,
  withGoogle,
  orgName,
  orgSlug,
}: {
  t: Translate;
  current: SignupStep;
  /** Google proves the address: no mail is sent and there is no password to choose. */
  withGoogle: boolean;
  orgName: string;
  orgSlug: string;
}) {
  const last = withGoogle
    ? { title: t('auth.signup.stepGoogle'), detail: t('auth.signup.stepGoogleDetail') }
    : { title: t('auth.signup.stepMail'), detail: t('auth.signup.stepMailDetail') };
  return (
    <>
      <AuthSteps
        current={current}
        doneLabel={t('auth.signup.stepDone')}
        steps={[
          { title: t('auth.signup.stepAccount'), detail: t('auth.signup.stepAccountDetail') },
          { title: t('auth.signup.stepOrg'), detail: t('auth.signup.stepOrgDetail') },
          last,
        ]}
      />
      {current > 1 && <OrgCard t={t} name={orgName.trim()} slug={orgSlug} />}
    </>
  );
}

/** Hidden from a screen reader: it repeats the two fields beside it, letter by letter. */
function OrgCard({ t, name, slug }: { t: Translate; name: string; slug: string }) {
  const shown = name || t('auth.signup.cardName');
  return (
    <div
      aria-hidden="true"
      data-testid="org-card"
      className="mt-7 overflow-hidden rounded-xl border border-border bg-surface"
    >
      <div className="flex items-center gap-3.5 p-4">
        <Avatar name={shown} size="lg" className="shrink-0" />
        <div className="min-w-0">
          <p
            className={`truncate font-display text-xl font-bold ${name ? 'text-foreground' : 'text-muted'}`}
          >
            {shown}
          </p>
          <p className="truncate font-mono text-xs text-foreground-secondary">
            {ORG_ADDRESS_PREFIX}
            {slug || '…'}
          </p>
        </div>
      </div>
      <p className="border-t border-border px-4 py-2.5 text-sm text-muted">
        {t('auth.signup.cardFirstEvent')}
      </p>
    </div>
  );
}

/** Above the form, and the only sign of the steps on a phone, where the hero half is hidden. */
export function SignupProgress({ t, current }: { t: Translate; current: SignupStep }) {
  return (
    <>
      <AuthStepBar total={3} current={current} />
      <p className="text-sm font-semibold text-foreground-secondary">
        {current === 1
          ? t('auth.signup.step1Label')
          : current === 2
            ? t('auth.signup.step2Label')
            : t('auth.signup.step3Label')}
      </p>
    </>
  );
}
