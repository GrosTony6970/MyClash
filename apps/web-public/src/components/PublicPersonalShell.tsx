'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Avatar, NavIcon, type NavIconName } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { fetchMe } from '@myclash/api-client';
import { getPublicApiUrl } from '../lib/api-url';
import { keptAt } from '../lib/kept-pages';
import { dropForeignAddress, signOut } from '../lib/phone-alerts';
import { thisPhoneIsOf } from './me/schedule-copy';
import { signInAgainHere } from '../lib/sign-in-return';
import { resolvePublicPersonal } from './public-personal-decision';
import { AppLegalFooter } from './AppLegalFooter';
import { BottomNav } from './BottomNav';
import { MyEventsNav } from './me/MyEventsNav';
import { useUnreadBroadcasts } from './me/useUnreadBroadcasts';

const navItems = [
  { href: '/me', labelKey: 'publicApp.personalShell.nav.dashboard', icon: 'eventOverview' },
  { href: '/me/profile', labelKey: 'publicApp.personalShell.nav.profile', icon: 'profile' },
  { href: '/me/follows', labelKey: 'publicApp.personalShell.nav.people', icon: 'persons' },
  { href: '/me/fightbook', labelKey: 'publicApp.personalShell.nav.fightBook', icon: 'fightBook' },
  { href: '/me/leagues', labelKey: 'publicApp.personalShell.nav.leagues', icon: 'leagues' },
  {
    href: '/me/notifications',
    labelKey: 'publicApp.personalShell.nav.notifications',
    icon: 'notifications',
  },
  { href: '/me/settings', labelKey: 'publicApp.personalShell.nav.settings', icon: 'settings' },
  { href: '/me/security', labelKey: 'publicApp.personalShell.nav.security', icon: 'security' },
  { href: '/me/events', labelKey: 'publicApp.personalShell.nav.events', icon: 'events' },
  { href: '/me/instructor', labelKey: 'publicApp.personalShell.nav.instructor', icon: 'workshops' },
] as const satisfies readonly { href: string; labelKey: string; icon: NavIconName }[];

function isActive(pathname: string, href: string) {
  // Exact-match the index + the events list: inside an event the MyEventsNav
  // sub-item carries the active state, so "Public events" must not light up.
  if (href === '/me' || href === '/me/events') return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function PublicPersonalShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  // The footer: read from `/me` with the rest, never a read of its own (ruling 353).
  const [account, setAccount] = useState<{ email: string | null; viaGoogle: boolean } | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  // True when this competitor account also holds a super-admin / organiser /
  // league grant — drives the "switch to admin workspace" escape hatch for the
  // user who signs in on the public app but manages tournaments on admin.
  const [hasAdminAccess, setHasAdminAccess] = useState(false);
  const apiUrl = getPublicApiUrl();
  const adminUrl = process.env['NEXT_PUBLIC_ADMIN_URL'] ?? 'https://admin.myclash.fr';
  const notificationsUnread = useUnreadBroadcasts(apiUrl);

  useEffect(() => {
    const controller = new AbortController();

    void (async () => {
      // A page the phone kept, on a network that hangs: `/me` may never answer, and she came for her
      // schedule. It is drawn at once, and the answer still counts when it comes.
      if (keptAt(window.location.pathname) !== null) setReady(true);
      const result = await fetchMe(apiUrl, { signal: controller.signal });
      if (!result.ok && result.kind === 'aborted') return;

      // `reachable` is false only when the read FAILED. Being signed out is not
      // a failure: /me is @Public() and answers `anonymous` with a 200, which
      // the resolver reads as sign_in. This shell used to send both to /login,
      // so a dropped connection signed a competitor out mid-event.
      const decision = resolvePublicPersonal(
        result.ok ? result.data : null,
        result.ok || result.kind === 'unauthenticated',
      );

      if (decision.kind === 'sign_in') {
        // Signing in returns to the page of the personal space that was asked for.
        signInAgainHere();
        return;
      }
      if (decision.kind === 'unverified') {
        // Keep them where they are. Their cookie is untouched and every call the
        // page makes still carries it; the chrome simply renders without a name.
        setReady(true);
        return;
      }

      // Before anything is drawn: the phone may hold the things of whoever was here before.
      const id = result.ok ? result.data.user?.id : null;
      if (id) thisPhoneIsOf(id);
      setDisplayName(decision.displayName);
      setPhotoUrl(decision.photoUrl);
      setAccount({ email: decision.email, viaGoogle: decision.viaGoogle });
      setHasAdminAccess(decision.hasAdminAccess);
      // The browser may still hold the alert address of whoever used it before (ruling 238).
      void dropForeignAddress(apiUrl);
      setReady(true);
    })();

    return () => controller.abort();
  }, [apiUrl]);

  // The /me read above only runs on mount, so a photo changed on the co-mounted
  // profile editor wouldn't show here until a full reload. FighterProfileClient
  // dispatches a `myclash:profile-photo` window event on upload/remove; mirror it.
  useEffect(() => {
    const onPhoto = (event: Event) => {
      const detail = (event as CustomEvent<{ url?: string | null }>).detail;
      setPhotoUrl(detail?.url ?? null);
    };
    window.addEventListener('myclash:profile-photo', onPhoto);
    return () => window.removeEventListener('myclash:profile-photo', onPhoto);
  }, []);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    await signOut(apiUrl, '/login');
  }

  const sidebar = (
    <>
      <nav
        aria-label={t('publicApp.personalShell.navigationLabel')}
        className="flex flex-col gap-1"
      >
        {navItems.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className={[
                'group flex items-center gap-3 rounded-md px-3 py-2 text-sm font-semibold transition-colors',
                active
                  ? 'bg-accent text-accent-foreground shadow-sm'
                  : 'text-muted hover:bg-foreground/10 hover:text-foreground',
              ].join(' ')}
            >
              <NavIcon name={item.icon} />
              <span>{t(item.labelKey)}</span>
              {item.href === '/me/notifications' && notificationsUnread > 0 && (
                <span
                  className="ml-auto inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-danger px-1.5 py-0.5 text-[0.65rem] font-bold text-danger-foreground"
                  aria-label={t('publicApp.me.nav.unreadLabel', { count: notificationsUnread })}
                >
                  {notificationsUnread > 9 ? '9+' : notificationsUnread}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <MyEventsNav onNavigate={() => setOpen(false)} />
      {/*
        Cross-domain switch to the admin/organiser workspace. A plain <a> (not a
        Next <Link>) because admin.${DOMAIN} is a separate app; the shared
        .${DOMAIN} session cookie carries the auth across. Target /dashboard so
        dual-role users hit the Platform / Event-organiser chooser there.
      */}
      {hasAdminAccess && (
        <div className="mt-4 border-t border-border pt-4">
          <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-muted">
            {t('publicApp.personalShell.adminWorkspaceSection')}
          </p>
          <a
            href={`${adminUrl}/dashboard`}
            className="group flex items-center gap-3 rounded-md px-3 py-2 text-sm font-semibold text-muted transition-colors hover:bg-foreground/10 hover:text-foreground"
          >
            <NavIcon name="switchWorkspace" />
            <span>{t('publicApp.personalShell.nav.adminWorkspace')}</span>
          </a>
        </div>
      )}
    </>
  );

  const accountFooter = account?.email ? (
    <div className="px-1">
      <p className="truncate text-xs font-medium text-muted" title={account.email}>
        {account.email}
      </p>
      {account.viaGoogle && (
        <p className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted">
          {t('publicApp.personalShell.viaGoogle')}
        </p>
      )}
    </div>
  ) : null;

  const logoutAction = (
    <button
      type="button"
      className="flex w-full items-center gap-3 rounded-md border border-border bg-background/40 px-3 py-2 text-left text-sm font-semibold text-foreground transition-colors hover:border-danger/60 hover:bg-danger/15 hover:text-foreground disabled:cursor-wait disabled:opacity-70"
      aria-label={t('publicApp.personalShell.logoutAriaLabel')}
      disabled={loggingOut}
      onClick={() => {
        void handleLogout();
      }}
    >
      <NavIcon name="logout" />
      <span>
        {loggingOut ? t('publicApp.personalShell.loggingOut') : t('publicApp.personalShell.logout')}
      </span>
    </button>
  );

  if (!ready) {
    return (
      <main
        data-accent="personal"
        className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground"
      >
        <p className="text-sm font-semibold text-muted">
          {t('publicApp.personalShell.checkingSession')}
        </p>
      </main>
    );
  }

  // Flex row with STICKY chrome, not fixed. Fixed chrome ignores document flow,
  // so the banners the root layout renders above this shell (maintenance,
  // legal update) would be painted over by the header and the sidebar.
  return (
    <div data-accent="personal" className="flex min-h-screen bg-background text-foreground">
      <aside
        data-theme="dark"
        className="sticky top-0 z-sidebar hidden h-screen w-72 shrink-0 flex-col border-r border-border bg-background px-4 py-5 text-foreground shadow-2xl lg:flex"
      >
        <div className="mb-7">
          <Link href="/me" className="flex items-center gap-3">
            <Image
              src="/brand/Logomini_nobackground.png"
              alt=""
              width={44}
              height={44}
              className="h-11 w-11"
              priority
            />
            <div>
              <p className="font-display text-lg font-bold tracking-wide">
                {t('publicApp.personalShell.brand')}
              </p>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">
                {t('publicApp.personalShell.role')}
              </p>
            </div>
          </Link>
          {displayName && (
            <div className="mt-2 flex items-center gap-2 pl-1">
              <p className="min-w-0 text-[0.7rem] text-muted">
                {t('publicApp.personalShell.loggedAs')}{' '}
                <span className="font-semibold text-foreground">{displayName}</span>
              </p>
              <Avatar size="md" name={displayName} src={photoUrl ?? undefined} />
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">{sidebar}</div>
        <div className="mt-4 space-y-3 border-t border-border pt-4">
          {accountFooter}
          {logoutAction}
          <AppLegalFooter placement="sidebar" />
        </div>
      </aside>

      {/* Right column — `min-w-0` so long names and wide cards can't blow the
          flex column out. */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-header border-b border-border bg-surface/95 shadow-sm backdrop-blur">
          <div className="flex h-16 items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-border text-foreground lg:hidden"
                aria-label={t('publicApp.personalShell.openMenu')}
                onClick={() => setOpen(true)}
              >
                <span className="flex flex-col gap-1" aria-hidden="true">
                  <span className="h-0.5 w-5 rounded bg-current" />
                  <span className="h-0.5 w-5 rounded bg-current" />
                  <span className="h-0.5 w-5 rounded bg-current" />
                </span>
              </button>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-accent">
                  {t('publicApp.personalShell.eyebrow')}
                </p>
                <p className="text-base font-bold text-foreground sm:text-lg">
                  {t('publicApp.personalShell.title')}
                </p>
              </div>
            </div>
            <div className="hidden items-center gap-2 rounded-full border border-border bg-background px-3 py-1 text-xs font-semibold text-muted sm:flex">
              <span className="h-2 w-2 rounded-full bg-danger" aria-hidden="true" />
              {t('publicApp.personalShell.status')}
            </div>
          </div>
        </header>

        {open && (
          <div className="fixed inset-0 z-overlay lg:hidden">
            <button
              type="button"
              aria-label={t('publicApp.personalShell.closeMenu')}
              className="absolute inset-0 bg-slate-950/60"
              onClick={() => setOpen(false)}
            />
            <div
              data-theme="dark"
              className="relative flex h-full w-80 max-w-[85vw] flex-col bg-background px-4 py-5 text-foreground shadow-2xl"
            >
              <div className="mb-6 flex items-center justify-between">
                <Link href="/me" className="flex items-center gap-3" onClick={() => setOpen(false)}>
                  <Image src="/brand/Logomini_nobackground.png" alt="" width={40} height={40} />
                  <span className="font-display text-lg font-bold">
                    {t('publicApp.personalShell.brand')}
                  </span>
                </Link>
                <button
                  type="button"
                  className="rounded-md border border-border px-3 py-1 text-sm text-foreground"
                  onClick={() => setOpen(false)}
                >
                  {t('publicApp.personalShell.close')}
                </button>
              </div>
              {displayName && (
                <div className="mb-4 flex items-center gap-2 pl-1">
                  <p className="min-w-0 text-[0.7rem] text-muted">
                    {t('publicApp.personalShell.loggedAs')}{' '}
                    <span className="font-semibold text-foreground">{displayName}</span>
                  </p>
                  <Avatar size="md" name={displayName} src={photoUrl ?? undefined} />
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto pr-1">{sidebar}</div>
              <div className="mt-4 space-y-3 border-t border-border pt-4">
                {logoutAction}
                <AppLegalFooter placement="sidebar" />
              </div>
            </div>
          </div>
        )}

        {/* `pb-20` clears the fixed mobile BottomNav; it has no desktop
            counterpart, hence `lg:pb-0`. */}
        <div id="main-content" className="flex-1 pb-20 lg:pb-0">
          {children}
        </div>
      </div>
      <BottomNav notificationsUnread={notificationsUnread} />
    </div>
  );
}
