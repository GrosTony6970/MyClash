'use client';

import Image from 'next/image';
import { getPublicApiUrl } from '@/lib/api-url';
import { useRouter } from 'next/navigation';
import { use, useState, type FormEvent } from 'react';
import {
  AuthAltLink,
  AuthDivider,
  AuthField,
  AuthNotice,
  AuthPanel,
  Button,
  GoogleIcon,
  useGoogleSignInOn,
} from '@myclash/ui';
import type { AuthPanelTab } from '@myclash/ui';
import { BackLink } from '../../src/components/BackLink';
import { LegalConsent } from '../../src/components/LegalConsent';
import { afterSignIn } from '../../src/lib/sign-in-return';
import { forgetSchedules } from '../../src/components/me/schedule-copy';
import { useI18n } from '@myclash/next-i18n/client';
import {
  requestMagicLink,
  requestPasswordReset,
  requestPasswordSignIn,
  requestSignUp,
  startGoogleSignIn,
} from './auth-requests';
import { useLinkWords } from './link-words';
import { missingField } from './missing-field';
import { initialTab, type Tab } from './initial-tab';
import { SignUpProgress, SignUpSent, SignUpSide } from './sign-up-side';

type Query = Promise<Record<string, string | string[] | undefined>>;

export default function PublicLoginPage({ searchParams }: { searchParams: Query }) {
  const { t } = useI18n();
  const router = useRouter();
  const query = use(searchParams);
  const [tab, setTab] = useState<Tab>(initialTab(query['tab']));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptedLegal, setAcceptedLegal] = useState(false);

  const [busy, setBusy] = useState(false);
  // A mailed link's door sends its reader here with the outcome in the address
  // (operator rulings 362, 371): the page opens on its sentence.
  const opensOn = useLinkWords(searchParams, t);
  const [message, setMessage] = useState<string | null>(opensOn.message);
  const [error, setError] = useState<string | null>(opensOn.error);
  /** The sentence of a sign-up whose mail is sent: it takes the place of the form. */
  const [signUpSent, setSignUpSent] = useState<string | null>(null);
  // Where signing in lands: the page the door was on, or the personal space.
  const landing = afterSignIn(query['next']);
  // Hidden while Google is off: a click would land on the sign-in server's error page (495).
  const googleOn = useGoogleSignInOn(process.env['NEXT_PUBLIC_SUPABASE_URL']);

  const apiUrl = getPublicApiUrl();
  // The organizer workspace is a different host, so the cross-link needs the
  // build-time value the rest of the app already reads (SiteHeader,
  // PublicPersonalShell). Passed by both compose files; the default is the
  // production host so a bare `next build` still emits a working link.
  const adminUrl = process.env['NEXT_PUBLIC_ADMIN_URL'] ?? 'https://admin.myclash.fr';

  function reset() {
    setMessage(null);
    setError(null);
    setSignUpSent(null);
  }

  /** Says which field is still empty, and answers whether none is. */
  function nothingMissing(needsPassword: boolean): boolean {
    const missing = missingField(email, password, needsPassword);
    reset();
    if (missing === 'email') setError(t('publicApp.login.errors.emailRequired'));
    if (missing === 'password') setError(t('publicApp.login.errors.passwordRequired'));
    return missing === null;
  }

  // Enter in a field, or a password manager, sends the form of the tab on screen.
  function submit(event: FormEvent) {
    event.preventDefault();
    if (tab === 'signin') void handlePasswordSignIn();
    else if (tab === 'signup') void handleSignUp();
    else void handleResetRequest();
  }

  async function handlePasswordSignIn() {
    if (busy || !nothingMissing(true)) return;
    setBusy(true);
    reset();
    const code = await requestPasswordSignIn(apiUrl, email, password);
    setBusy(false);
    if (code === 'ok') {
      // The phone is this person's now: a schedule it kept was somebody else's.
      forgetSchedules();
      router.replace(landing);
      return;
    }
    setError(
      code === 'email_not_confirmed'
        ? t('publicApp.login.errors.emailNotConfirmed')
        : code === 'wrong_password'
          ? t('publicApp.login.errors.passwordLoginFailed')
          : t('publicApp.login.errors.signInFailed'),
    );
  }

  async function handleSignUp() {
    // No password: she chooses it on the page the mailed link opens (ruling "Pre-takeover").
    if (busy || !nothingMissing(false)) return;
    if (!acceptedLegal) {
      setError(t('legal.accept.required'));
      return;
    }
    setBusy(true);
    reset();
    const code = await requestSignUp(apiUrl, email, landing);
    setBusy(false);
    if (code === 'ok') {
      setSignUpSent(t('publicApp.login.signupCheckEmail', { email: email.trim() }));
      return;
    }
    setError(
      code === 'signups_disabled'
        ? t('publicApp.login.errors.signupsDisabled')
        : code === 'maintenance'
          ? t('common.apiFailure.readOnlyMode')
          : code === 'legal_stale'
            ? t('legal.accept.stale')
            : t('publicApp.login.errors.signupFailed'),
    );
  }

  async function handleSendMagicLink() {
    if (busy || !nothingMissing(false)) return;
    setBusy(true);
    reset();
    const sent = await requestMagicLink(apiUrl, email, landing);
    setBusy(false);
    if (sent) setMessage(t('publicApp.login.checkEmail'));
    else setError(t('publicApp.login.errors.magicLinkFailed'));
  }

  async function handleResetRequest() {
    if (busy || !nothingMissing(false)) return;
    setBusy(true);
    reset();
    await requestPasswordReset(apiUrl, email);
    setBusy(false);
    // The same notice whether or not the address exists — the endpoint does not
    // enumerate accounts, and neither does this.
    setMessage(t('publicApp.login.resetCheckEmail'));
  }

  async function continueWithGoogle() {
    reset();
    const started = await startGoogleSignIn(window.location.origin, landing);
    if (!started) setError(t('auth.oauth.errors.startFailed'));
  }

  const tabs: ReadonlyArray<AuthPanelTab<Tab>> = [
    { value: 'signin', label: t('publicApp.login.tabSignIn') },
    { value: 'signup', label: t('publicApp.login.tabSignUp') },
  ];

  const signingUp = tab === 'signup';
  const step = signUpSent ? 2 : 1;

  return (
    <AuthPanel<Tab>
      mainId="main-content"
      accent="personal"
      brandHref="/"
      brandName={t('app.name')}
      eyebrow={t('publicApp.login.eyebrow')}
      title={signingUp ? t('publicApp.login.sideTitle') : t('publicApp.login.title')}
      subtitle={signingUp ? t('publicApp.login.sideSubtitle') : t('publicApp.login.subtitle')}
      brandMark={
        <Image
          src="/brand/Logomini_nobackground.png"
          alt=""
          width={48}
          height={48}
          priority
          className="h-11 w-11 lg:h-12 lg:w-12"
        />
      }
      heroArt={
        signingUp ? undefined : (
          <Image
            src="/brand/Login_logo.png"
            alt=""
            width={1344}
            height={960}
            className="mx-auto mb-8 h-auto w-full max-w-md"
            priority
          />
        )
      }
      heroDetail={signingUp ? <SignUpSide t={t} current={step} /> : undefined}
      tabs={tabs}
      activeTab={tab}
      onTabChange={(value) => {
        setTab(value);
        reset();
      }}
      tabsLabel={t('publicApp.login.tabsLabel')}
      footer={
        tab === 'reset' ? (
          <button
            type="button"
            onClick={() => {
              setTab('signin');
              reset();
            }}
            className="text-sm font-semibold text-muted hover:text-foreground"
          >
            ← {t('publicApp.login.tabSignIn')}
          </button>
        ) : (
          // The app's one back affordance rather than muted text: sitting under
          // a hairline below two full-width buttons, a bare link did not read
          // as clickable at all. Every token BackLink uses is redefined under
          // the panel's data-theme="dark", so the pill reads correctly here.
          <BackLink href="/" label={t('publicApp.login.backToEvents')} />
        )
      }
    >
      {signingUp && <SignUpProgress t={t} current={step} />}
      {signUpSent ? (
        <SignUpSent t={t} sentence={signUpSent} onStartAgain={reset} />
      ) : (
        <>
          {tab === 'reset' ? (
            <>
              <h2 className="text-2xl font-black">{t('publicApp.login.resetTitle')}</h2>
              <p className="text-sm leading-6 text-muted">
                {t('publicApp.login.resetDescription')}
              </p>
            </>
          ) : (
            <>
              <h2 className="text-2xl font-black">
                {tab === 'signin'
                  ? t('publicApp.login.formTitle')
                  : t('publicApp.login.signupTitle')}
              </h2>
              <p className="text-sm leading-6 text-muted">
                {tab === 'signin'
                  ? t('publicApp.login.formDescription')
                  : t('publicApp.login.signupDescription')}
              </p>
              {/* Both halves follow the tab: an organizer who is signing in wants
              the other login, one who is creating an account wants the
              organizer signup, which web-admin serves at its own route. */}
              <AuthAltLink
                prompt={
                  tab === 'signin'
                    ? t('publicApp.login.organizerPrompt')
                    : t('publicApp.login.organizerSignupPrompt')
                }
                label={
                  tab === 'signin'
                    ? t('publicApp.login.organizerLink')
                    : t('publicApp.login.organizerSignupLink')
                }
                href={tab === 'signin' ? `${adminUrl}/login` : `${adminUrl}/signup`}
              />
            </>
          )}

          {/* `space-y-4`: the panel spaces its DIRECT children, and the form is one
          of them, so it spaces its own fields the same way. `noValidate`: the
          page says what is missing, in its own words and language. */}
          <form className="space-y-4" noValidate onSubmit={submit}>
            <AuthField
              id="email"
              type="email"
              autoComplete="email"
              label={t('auth.login.emailAddress')}
              placeholder={t('auth.login.emailPlaceholder')}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />

            {tab === 'signin' && (
              <AuthField
                id="password"
                type="password"
                autoComplete="current-password"
                label={t('auth.login.password')}
                placeholder={t('auth.login.passwordPlaceholder')}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            )}

            {tab === 'signup' && (
              <LegalConsent checked={acceptedLegal} onChange={setAcceptedLegal} />
            )}

            {tab === 'signin' && (
              <Button
                type="submit"
                disabled={busy}
                loading={busy}
                variant="primary"
                className="w-full py-3"
              >
                {busy ? t('auth.login.signingIn') : t('auth.login.signIn')}
              </Button>
            )}

            {tab === 'signup' && (
              <Button
                type="submit"
                disabled={busy || !acceptedLegal}
                loading={busy}
                variant="primary"
                className="w-full py-3"
              >
                {busy ? t('common.loading') : t('publicApp.login.createAccount')}
              </Button>
            )}

            {tab === 'reset' && (
              <Button
                type="submit"
                disabled={busy}
                loading={busy}
                variant="primary"
                className="w-full py-3"
              >
                {busy ? t('common.loading') : t('publicApp.login.sendResetLink')}
              </Button>
            )}
          </form>

          {tab === 'signin' && (
            <button
              type="button"
              onClick={() => {
                setTab('reset');
                reset();
              }}
              className="text-xs font-semibold text-muted underline-offset-2 hover:text-foreground hover:underline"
            >
              {t('publicApp.login.forgotPassword')}
            </button>
          )}

          {tab !== 'reset' && (
            <>
              <AuthDivider label={t('publicApp.login.or')} />

              <Button
                type="button"
                disabled={busy}
                loading={busy}
                variant="ghost"
                className="w-full py-3"
                onClick={() => void handleSendMagicLink()}
              >
                {t('publicApp.login.sendMagicLink')}
              </Button>

              {googleOn && (
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full py-3"
                  leftIcon={<GoogleIcon />}
                  onClick={() => void continueWithGoogle()}
                >
                  {t('auth.oauth.continueWithGoogle')}
                </Button>
              )}
            </>
          )}

          {message && <AuthNotice tone="success">{message}</AuthNotice>}
          {error && <AuthNotice tone="error">{error}</AuthNotice>}
        </>
      )}
    </AuthPanel>
  );
}
