'use client';

import { AuthStepBar, AuthSteps, Button } from '@myclash/ui';

type Translate = (key: string) => string;

/** The address, then the mail. The third step, the fighter profile, is in the personal space. */
export type SignUpStep = 1 | 2;

/** The hero half of the panel while an account is made: the steps of a sign-up. */
export function SignUpSide({ t, current }: { t: Translate; current: SignUpStep }) {
  return (
    <AuthSteps
      current={current}
      doneLabel={t('publicApp.login.stepDone')}
      steps={[
        { title: t('publicApp.login.stepEmail'), detail: t('publicApp.login.stepEmailDetail') },
        { title: t('publicApp.login.stepMail'), detail: t('publicApp.login.stepMailDetail') },
        { title: t('publicApp.login.stepProfile'), detail: t('publicApp.login.stepProfileDetail') },
      ]}
    />
  );
}

/** Above the form, and the only sign of the steps on a phone, where the hero half is hidden. */
export function SignUpProgress({ t, current }: { t: Translate; current: SignUpStep }) {
  return (
    <>
      <AuthStepBar total={3} current={current} />
      <p className="text-sm font-semibold text-foreground-secondary">
        {current === 1 ? t('publicApp.login.step1Label') : t('publicApp.login.step2Label')}
      </p>
    </>
  );
}

/** The mail is sent. `sentence` names the address, so a wrong one is seen here. */
export function SignUpSent({
  t,
  sentence,
  onStartAgain,
}: {
  t: Translate;
  sentence: string;
  onStartAgain: () => void;
}) {
  return (
    <>
      <h2 className="text-2xl font-black">{t('publicApp.login.signupSentTitle')}</h2>
      <p className="text-sm leading-6 text-foreground-secondary" role="status">
        {sentence}
      </p>
      <Button type="button" variant="ghost" className="w-full py-3" onClick={onStartAgain}>
        {t('publicApp.login.startAgain')}
      </Button>
    </>
  );
}
