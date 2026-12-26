'use client';

import Image from 'next/image';
import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { failureFromError } from '@myclash/api-client';
import { api } from '../../src/lib/api';
import { magicLinkFailureKey } from '../../src/lib/sign-in-failure';
import { FormError, LabelledInput, SubmitButton } from './fields';

/**
 * Magic-link sign-in for a MyClash account.
 *
 * The organiser's door, not the volunteer's: an event staff PIN account has no
 * email and cannot use this. Kept beside the PIN form because an organiser
 * arriving at the staff app should not have to find a different host.
 *
 * The link opens the organisers' app, where she opens the bout to score: the
 * pistes of this app open with a PIN alone.
 *
 * Owns its own "check your email" state, which is why it renders that screen
 * itself rather than lifting a `submitted` flag into the page — the PIN form
 * has no such state and must not be unmounted by it.
 */
export function MagicLinkForm() {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api.post('/api/v1/auth/magic-link', {
        email,
        type: 'login',
        redirectTo: '/dashboard',
      });
      setSubmitted(true);
    } catch (err) {
      setError(t(magicLinkFailureKey(failureFromError(err))));
    } finally {
      setLoading(false);
    }
  }

  if (submitted) {
    return <CheckEmailNotice email={email} onAnotherAddress={() => setSubmitted(false)} />;
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <WhoseForm />
      <LabelledInput
        id="email"
        label={t('scoring.login.emailAddress')}
        value={email}
        onChange={setEmail}
        type="email"
        autoComplete="email"
        placeholder={t('scoring.login.emailPlaceholder')}
      />
      <FormError message={error} />
      <SubmitButton
        busy={loading}
        label={loading ? t('scoring.login.sending') : t('scoring.login.sendLoginLink')}
      />
    </form>
  );
}

/** Says whose form this is: volunteers typed their email here (quick win S3). */
function WhoseForm() {
  const { t } = useI18n();

  return (
    <div>
      <h2 className="text-sm font-bold uppercase tracking-wide text-muted">
        {t('scoring.login.accountAccess')}
      </h2>
      <p className="mt-1 text-sm text-muted">{t('scoring.login.accountAccessHint')}</p>
    </div>
  );
}

function CheckEmailNotice({
  email,
  onAnotherAddress,
}: {
  email: string;
  onAnotherAddress: () => void;
}) {
  const { t } = useI18n();

  return (
    <div className="text-center">
      <Image
        src="/brand/Logomini_nobackground.png"
        alt={t('metadata.scoringTitle')}
        width={80}
        height={80}
        className="mx-auto mb-6 h-20 w-20"
      />
      <h2 className="text-2xl font-bold mb-4">{t('scoring.login.checkEmailTitle')}</h2>
      <p className="text-muted">
        {t('scoring.login.checkEmailPrefix')} <strong className="text-foreground">{email}</strong>.{' '}
        {t('scoring.login.checkEmailSuffix')}
      </p>
      <p className="mt-4 text-sm text-muted">{t('scoring.login.linkExpires')}</p>
      {/* A mistyped address was a dead end: the form came back only on a reload. */}
      <button
        type="button"
        onClick={onAnotherAddress}
        className="mt-4 min-h-[44px] px-3 text-sm text-muted underline hover:text-foreground"
      >
        {t('scoring.login.useAnotherAddress')}
      </button>
    </div>
  );
}
