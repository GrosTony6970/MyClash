'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { statusLabel, useConfirm } from '@myclash/ui';
import type { PlatformRole } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { fetchMe } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { BackLink } from '@/components/BackLink';

/**
 * The refusal sentence, always a string.
 *
 * `failureMessage` answers `null` for an aborted request, and nine call sites
 * below would each need that narrowing. None of them passes a signal, so the
 * abort cannot arrive here at all — and if one ever gains one, falling to the
 * caller's own fallback beats an empty error box.
 */
function reasonOr(failure: ApiFailure, t: (key: string) => string, fallback: string): string {
  return failureMessage(failure, t, fallback) ?? fallback;
}

const ORG_ROLES = [
  'owner',
  'admin',
  'editor',
  'scorekeeper',
  'referee',
  'workshop_lead',
  'read_only',
] as const;

type OrgRole = (typeof ORG_ROLES)[number];

/** Names the tier held, including the "none" case. */
function platformRoleLabelKey(role: PlatformRole | null): string {
  if (role === 'super_admin') return 'admin.users.role.superAdmin';
  if (role === 'platform_admin') return 'admin.users.role.platformAdmin';
  if (role === 'platform_viewer') return 'admin.users.role.platformViewer';
  return 'admin.users.role.none';
}

interface UserOrgMembership {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
}

interface AdminUser {
  id: string;
  email?: string;
  display_name?: string | null;
  organizations: UserOrgMembership[];
  platform_role?: PlatformRole | null;
}

interface OrgRow {
  id: string;
  name: string;
  slug: string;
}

export default function AdminUserEditPage() {
  const params = useParams<{ id: string }>();
  const userId = params.id;
  const apiUrl = getPublicApiUrl();
  const { t } = useI18n();
  const { confirm, confirmDialog } = useConfirm();

  const [user, setUser] = useState<AdminUser | null>(null);
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [accountForm, setAccountForm] = useState<{ email: string; displayName: string }>({
    email: '',
    displayName: '',
  });
  const [busy, setBusy] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [addOrgId, setAddOrgId] = useState('');
  const [addRole, setAddRole] = useState<OrgRole>('admin');
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  // Temp password vault — see admin-users.service.revealTempPassword.
  // Status values mirror what the backend returns:
  //   'active'           → plaintext present in `tempPassword`
  //   'password_changed' → user has reset their own password; locked
  //   'expired'          → row is gone (no temp, 7-day TTL, or admin lock)
  //   null               → not loaded yet
  const [tempPasswordStatus, setTempPasswordStatus] = useState<
    'active' | 'password_changed' | 'expired' | null
  >(null);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [tempPasswordRevealed, setTempPasswordRevealed] = useState(false);
  const [tempPasswordCopied, setTempPasswordCopied] = useState(false);
  const [resetEmailSent, setResetEmailSent] = useState(false);

  useEffect(() => {
    // Ended with the page: `/me` renews a login, and an answer after a sign-out would bring it back.
    const controller = new AbortController();
    // MeResponseDto NESTS the account: the id is at `user.id`, not at the top
    // level. This read said `data.id`, so currentUserId was permanently null
    // and the "you cannot change your own platform role" guard below it had
    // never once fired. `MeSession` is why that cannot recur — the old `data.id`
    // no longer compiles, where the hand-written `{ user?: { id?: string } }`
    // cast it replaced would have accepted either spelling.
    //
    // `fetchMe` reads the unprefixed identity route. This page was the last
    // caller of the auth-prefixed twin, which answers with the same DTO but does
    // not consolidate a guest cookie. Paths are named in prose here rather than
    // written out: frontend-route-contract.test.ts scans comments as well as
    // code, and a path followed by a full stop reads to it as a route that does
    // not exist.
    void fetchMe(apiUrl, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted)
        setCurrentUserId(result.ok ? (result.data.user?.id ?? null) : null);
    });
    return () => controller.abort();
  }, [apiUrl]);

  const fetchUser = useCallback(async () => {
    const r = await apiRequest<{ user: AdminUser }>(apiUrl, `/api/v1/admin/users/${userId}`);
    if (!r.ok) {
      throw new Error(reasonOr(r, t, t('admin.users.edit.saveError')));
    }
    setUser(r.data.user);
    setAccountForm({ email: r.data.user.email ?? '', displayName: r.data.user.display_name ?? '' });
  }, [apiUrl, userId, t]);

  /**
   * Hits the reveal endpoint. The endpoint itself flips status to
   * `password_changed` / `expired` lazily — every call refreshes our
   * local view of "is the temp still valid".
   */
  const fetchTempPassword = useCallback(async () => {
    const r = await apiRequest<
      { status: 'active'; password: string } | { status: 'password_changed' | 'expired' }
    >(apiUrl, `/api/v1/admin/users/${userId}/temp-password`);
    // Silent by design: the password row simply does not render.
    if (!r.ok) return;
    setTempPasswordStatus(r.data.status);
    setTempPassword(r.data.status === 'active' ? r.data.password : null);
    setTempPasswordRevealed(false);
    setTempPasswordCopied(false);
  }, [apiUrl, userId]);

  async function lockTempPassword() {
    if (
      !(await confirm({
        confirmLabel: t('actions.confirm'),
        cancelLabel: t('actions.cancel'),
        title: t('admin.users.edit.tempPasswordLockConfirm'),
        danger: true,
      }))
    )
      return;
    setBusy(true);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/admin/users/${userId}/temp-password`, {
        method: 'DELETE',
      });
      if (!r.ok) throw new Error(reasonOr(r, t, t('admin.users.edit.saveError')));
      await fetchTempPassword();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.users.edit.saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function copyTempPassword() {
    if (!tempPassword) return;
    try {
      await navigator.clipboard.writeText(tempPassword);
      setTempPasswordCopied(true);
      setTimeout(() => setTempPasswordCopied(false), 1500);
    } catch {
      // Clipboard write can fail under tighter browser sandboxes — fall
      // back silently; the password is still visible on screen.
    }
  }

  const fetchOrgs = useCallback(async () => {
    const r = await apiRequest<{ organizations?: OrgRow[] } | OrgRow[]>(
      apiUrl,
      '/api/v1/admin/organizations',
    );
    if (!r.ok) {
      throw new Error(reasonOr(r, t, t('admin.users.edit.saveError')));
    }
    const list = Array.isArray(r.data) ? r.data : (r.data.organizations ?? []);
    setOrgs(list);
  }, [apiUrl, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async data fetch on mount; state set after await, not synchronously
    void fetchUser().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : t('admin.users.edit.saveError'));
    });
    void fetchOrgs().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : t('admin.users.edit.saveError'));
    });
    void fetchTempPassword().catch(() => {
      // Non-fatal — the section just won't render the password row.
    });
  }, [fetchUser, fetchOrgs, fetchTempPassword, t]);

  const availableOrgs = useMemo(() => {
    if (!user) return orgs;
    const taken = new Set(user.organizations.map((o) => o.id));
    return orgs.filter((o) => !taken.has(o.id));
  }, [orgs, user]);

  useEffect(() => {
    if (availableOrgs.length > 0 && !availableOrgs.find((o) => o.id === addOrgId)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- keep the selected add-org valid when the available list changes
      setAddOrgId(availableOrgs[0]!.id);
    } else if (availableOrgs.length === 0) {
      setAddOrgId('');
    }
  }, [availableOrgs, addOrgId]);

  async function saveAccount() {
    setBusy(true);
    setError(null);
    setSavedFlash(false);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/admin/users/${userId}`, {
        method: 'PATCH',
        body: {
          email: accountForm.email.trim() || undefined,
          displayName: accountForm.displayName.trim(),
        },
      });
      if (!r.ok) throw new Error(reasonOr(r, t, t('admin.users.edit.saveError')));
      setSavedFlash(true);
      await fetchUser();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.users.edit.saveError'));
    } finally {
      setBusy(false);
    }
  }

  async function updateRole(orgId: string, role: OrgRole) {
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/admin/users/${userId}/organizations/${orgId}`, {
        method: 'PATCH',
        body: { role },
      });
      if (!r.ok) throw new Error(reasonOr(r, t, t('admin.users.edit.roleUpdateError')));
      await fetchUser();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.users.edit.roleUpdateError'));
    } finally {
      setBusy(false);
    }
  }

  async function removeMembership(org: UserOrgMembership) {
    if (
      !(await confirm({
        confirmLabel: t('actions.confirm'),
        cancelLabel: t('actions.cancel'),
        title: t('admin.users.edit.confirmRemove', { organization: org.name }),
        danger: true,
      }))
    )
      return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/admin/users/${userId}/organizations/${org.id}`, {
        method: 'DELETE',
      });
      if (!r.ok) throw new Error(reasonOr(r, t, t('admin.users.edit.removeError')));
      await fetchUser();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.users.edit.removeError'));
    } finally {
      setBusy(false);
    }
  }

  async function regeneratePassword() {
    if (!user) return;
    if (
      !(await confirm({
        confirmLabel: t('actions.confirm'),
        cancelLabel: t('actions.cancel'),
        title: t('admin.users.edit.regeneratePasswordConfirm'),
        danger: true,
      }))
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ temporaryPassword?: string }>(
        apiUrl,
        `/api/v1/admin/users/${userId}/regenerate-temp-password`,
        { method: 'POST' },
      );
      if (!r.ok) {
        throw new Error(reasonOr(r, t, t('admin.users.edit.regeneratePasswordFailed')));
      }
      // A 2xx with no password is the API answering the wrong shape, not a
      // refusal, so there is no server sentence to read for it.
      if (!r.data.temporaryPassword) {
        throw new Error(t('admin.users.edit.regeneratePasswordFailed'));
      }
      // Re-reads the vault rather than trusting the response: this is the same
      // path the operator will use tomorrow, so exercising it now is what
      // proves the new baseline actually took.
      await fetchTempPassword();
      setTempPasswordRevealed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.users.edit.regeneratePasswordFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function sendResetEmail() {
    if (!user) return;
    if (
      !(await confirm({
        confirmLabel: t('actions.confirm'),
        cancelLabel: t('actions.cancel'),
        title: t('admin.users.edit.sendResetEmailConfirm'),
      }))
    )
      return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/admin/users/${userId}/send-password-reset`, {
        method: 'POST',
      });
      if (!r.ok) throw new Error(reasonOr(r, t, t('admin.users.edit.sendResetEmailFailed')));
      setResetEmailSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.users.edit.sendResetEmailFailed'));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Set or clear the account's platform tier.
   *
   * One PUT for all three tiers and a DELETE for none, matching the API: the
   * tiers are mutually exclusive by the primary key on platform_roles, so
   * there is no grant/revoke pair to keep in step.
   */
  async function savePlatformRole(next: PlatformRole | '') {
    if (!user) return;
    if (
      !(await confirm({
        confirmLabel: t('actions.confirm'),
        cancelLabel: t('actions.cancel'),
        title: t('admin.users.edit.platformRoleConfirm'),
        danger: true,
      }))
    ) {
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/admin/users/${userId}/platform-role`, {
        method: next ? 'PUT' : 'DELETE',
        ...(next ? { body: { role: next } } : {}),
      });
      if (!r.ok) throw new Error(reasonOr(r, t, t('admin.users.edit.platformRoleFailed')));
      await fetchUser();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.users.edit.platformRoleFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function addMembership() {
    if (!addOrgId) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/admin/users/${userId}/organizations`, {
        method: 'POST',
        body: { organizationId: addOrgId, role: addRole },
      });
      if (!r.ok) throw new Error(reasonOr(r, t, t('admin.users.edit.addError')));
      await fetchUser();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.users.edit.addError'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="p-8 max-w-2xl">
      <BackLink href="/admin/users" label={t('admin.users.edit.backToList')} className="mb-2" />
      <h1 className="font-display font-bold text-2xl sm:text-3xl mb-6">
        {t('admin.users.edit.title')}
      </h1>

      {error && (
        <div className="mb-4 rounded-md border border-danger/30 bg-danger/10 px-4 py-2 text-sm text-danger">
          {error}
        </div>
      )}
      {savedFlash && (
        <div className="mb-4 rounded-md border border-success/30 bg-success/10 px-4 py-2 text-sm text-success">
          {t('admin.users.edit.saved')}
        </div>
      )}

      <section className="mb-8 rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-wider text-muted">
          {t('admin.users.edit.accountSection')}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-foreground-secondary">
            {t('admin.users.edit.email')}
            <input
              type="email"
              value={accountForm.email}
              onChange={(e) => setAccountForm((s) => ({ ...s, email: e.target.value }))}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
            />
          </label>
          <label className="text-xs font-medium text-foreground-secondary">
            {t('admin.users.edit.displayName')}
            <input
              type="text"
              value={accountForm.displayName}
              onChange={(e) => setAccountForm((s) => ({ ...s, displayName: e.target.value }))}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
            />
          </label>
        </div>
        <button
          type="button"
          onClick={() => void saveAccount()}
          disabled={busy || !user}
          className="mt-4 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
        >
          {t('admin.users.edit.save')}
        </button>
      </section>

      {tempPasswordStatus && (
        <section className="mb-8 rounded-lg border border-border bg-surface p-5 shadow-sm">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
            {t('admin.users.edit.tempPasswordSection')}
          </h2>
          {tempPasswordStatus === 'active' && tempPassword ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type={tempPasswordRevealed ? 'text' : 'password'}
                  value={tempPassword}
                  readOnly
                  className="flex-1 rounded-md border border-border bg-background px-3 py-2 font-mono text-sm"
                />
                <button
                  type="button"
                  onClick={() => setTempPasswordRevealed((v) => !v)}
                  className="rounded-md border border-border px-3 py-2 text-xs font-semibold text-foreground-secondary hover:bg-background"
                >
                  {tempPasswordRevealed
                    ? t('admin.users.edit.tempPasswordHide')
                    : t('admin.users.edit.tempPasswordReveal')}
                </button>
                <button
                  type="button"
                  onClick={() => void copyTempPassword()}
                  className="rounded-md border border-border px-3 py-2 text-xs font-semibold text-foreground-secondary hover:bg-background"
                >
                  {tempPasswordCopied
                    ? t('admin.users.edit.tempPasswordCopied')
                    : t('admin.users.edit.tempPasswordCopy')}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-muted">
                <span>{t('admin.users.edit.tempPasswordHint')}</span>
                <button
                  type="button"
                  onClick={() => void lockTempPassword()}
                  disabled={busy}
                  className="rounded-md border border-danger/30 px-2.5 py-1 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-50"
                >
                  {t('admin.users.edit.tempPasswordLockNow')}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted italic">
              {tempPasswordStatus === 'password_changed'
                ? t('admin.users.edit.tempPasswordLocked')
                : t('admin.users.edit.tempPasswordExpired')}
            </p>
          )}
        </section>
      )}

      <section className="mb-8 rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-wider text-muted">
          {t('admin.users.edit.passwordSection')}
        </h2>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-md text-sm text-foreground-secondary">
              {t('admin.users.edit.regeneratePasswordHelp')}
            </p>
            <button
              type="button"
              onClick={() => void regeneratePassword()}
              disabled={busy || !user}
              className="rounded-md border border-border px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50"
            >
              {t('admin.users.edit.regeneratePassword')}
            </button>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-3 border-t border-border pt-4">
            <p className="max-w-md text-sm text-foreground-secondary">
              {t('admin.users.edit.sendResetEmailHelp')}
            </p>
            <button
              type="button"
              onClick={() => void sendResetEmail()}
              disabled={busy || !user}
              className="rounded-md border border-border px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50"
            >
              {resetEmailSent
                ? t('admin.users.edit.sendResetEmailSent')
                : t('admin.users.edit.sendResetEmail')}
            </button>
          </div>
        </div>
      </section>

      <section className="mb-8 rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-wider text-muted">
          {t('admin.users.edit.platformRoleSection')}
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-foreground-secondary">
            {t(platformRoleLabelKey(user?.platform_role ?? null))}
          </p>
          {currentUserId === userId ? (
            <span className="text-xs italic text-muted">
              {t('admin.users.edit.platformRoleSelfDisabled')}
            </span>
          ) : (
            <select
              value={user?.platform_role ?? ''}
              disabled={busy || !user}
              onChange={(event) => void savePlatformRole(event.target.value as PlatformRole | '')}
              aria-label={t('admin.users.edit.platformRoleSection')}
              className="rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground disabled:opacity-50"
            >
              <option value="">{t('admin.users.role.none')}</option>
              <option value="platform_viewer">{t('admin.users.role.platformViewer')}</option>
              <option value="platform_admin">{t('admin.users.role.platformAdmin')}</option>
              <option value="super_admin">{t('admin.users.role.superAdmin')}</option>
            </select>
          )}
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-5 shadow-sm">
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-wider text-muted">
          {t('admin.users.edit.organizationsSection')}
        </h2>

        {user && user.organizations.length === 0 ? (
          <p className="text-sm text-muted italic">{t('admin.users.edit.empty')}</p>
        ) : (
          <ul className="mb-4 divide-y divide-border">
            {(user?.organizations ?? []).map((org) => (
              <li key={org.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">{org.name}</p>
                  <p className="font-mono text-xs text-muted">{org.slug}</p>
                </div>
                <select
                  value={org.role}
                  disabled={busy}
                  onChange={(e) => void updateRole(org.id, e.target.value as OrgRole)}
                  className="rounded-md border border-border px-2 py-1 text-xs"
                >
                  {ORG_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {statusLabel('orgRole', role, t)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void removeMembership(org)}
                  disabled={busy}
                  className="rounded-md border border-danger/30 px-2.5 py-1 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-50"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
          <label className="text-xs font-medium text-foreground-secondary">
            {t('admin.users.edit.organizationLabel')}
            <select
              value={addOrgId}
              onChange={(e) => setAddOrgId(e.target.value)}
              disabled={availableOrgs.length === 0 || busy}
              className="mt-1 block min-w-[12rem] rounded-md border border-border px-2 py-1.5 text-sm"
            >
              {availableOrgs.length === 0 ? (
                <option value="">{t('admin.users.edit.chooseOrganization')}</option>
              ) : (
                availableOrgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))
              )}
            </select>
          </label>
          <label className="text-xs font-medium text-foreground-secondary">
            {t('admin.users.edit.role')}
            <select
              value={addRole}
              onChange={(e) => setAddRole(e.target.value as OrgRole)}
              disabled={busy}
              className="mt-1 block rounded-md border border-border px-2 py-1.5 text-sm"
            >
              {ORG_ROLES.map((role) => (
                <option key={role} value={role}>
                  {statusLabel('orgRole', role, t)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void addMembership()}
            disabled={busy || !addOrgId}
            className="rounded-md bg-info px-3 py-1.5 text-sm font-semibold text-white hover:bg-info/90 disabled:opacity-50"
          >
            {busy ? t('admin.users.edit.adding') : t('admin.users.edit.add')}
          </button>
        </div>
      </section>
      {confirmDialog}
    </main>
  );
}
