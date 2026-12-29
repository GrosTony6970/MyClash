'use client';

import { useEffect, useState } from 'react';
import { apiRequest, fetchRenewingLogin } from '@myclash/api-client';
import { formatInZone, localeToBcp47 } from '@myclash/time';
import { Button, Skeleton } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { getPublicApiUrl } from '../../src/lib/api-url';
import {
  dropForeignAddress,
  savedForMe,
  turnOffPhoneAlerts,
  workerReady,
} from '../../src/lib/phone-alerts';
import { signInAgainHere } from '../../src/lib/sign-in-return';
import { markBroadcastsSeen } from '../../src/components/me/useUnreadBroadcasts';

type PermissionStateLabel = NotificationPermission | 'unsupported' | 'loading';

type BroadcastSeverity = 'info' | 'warning' | 'alert';

interface BroadcastNotification {
  id: string;
  eventName: string | null;
  /** Every message has an Event, every Event a zone: its time is shown on the Event's clock. */
  eventTimezone: string;
  severity: BroadcastSeverity;
  title: string;
  body: string;
  createdAt: string;
}

/** A message's time on its Event's clock, with the zone's name: "14 Oct, 09:12 CEST". */
const MESSAGE_TIME: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short',
};

const severityClasses: Record<BroadcastSeverity, string> = {
  info: 'border-info/40 bg-info/10 text-info',
  warning: 'border-warning/40 bg-warning/10 text-warning',
  alert: 'border-danger/40 bg-danger/10 text-danger',
};

function base64UrlToArrayBuffer(value: string): ArrayBuffer {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = `${value}${padding}`.replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);

  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }

  return buffer;
}

export default function NotificationSettingsClient() {
  // Resolved here, not handed down from the server page: a server-resolved URL
  // is the docker-internal host, which the browser can't reach.
  const apiUrl = getPublicApiUrl();
  const { t, locale } = useI18n();
  const [permission, setPermission] = useState<PermissionStateLabel>('loading');
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);
  // The server could not say whose this browser's address is: neither "on" nor "off" is known.
  const [unchecked, setUnchecked] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // null while the read is out: the inbox shows a placeholder, never "no messages".
  const [broadcasts, setBroadcasts] = useState<BroadcastNotification[] | null>(null);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (
        !('Notification' in window) ||
        !('serviceWorker' in navigator) ||
        !('PushManager' in window)
      ) {
        setPermission('unsupported');
        return;
      }

      setPermission(Notification.permission);
      workerReady()
        .then((registration) => {
          if (!registration) throw new Error('no worker in this browser');
          return registration.pushManager.getSubscription();
        })
        .then(async (subscription) => {
          // The browser holds one address whoever is signed in: only the server knows whether
          // it rings for THIS account (ruling 238).
          const saved = subscription ? await savedForMe(apiUrl, subscription.endpoint) : 'no';
          setEnabled(saved === 'yes');
          setUnchecked(saved === 'unknown');
        })
        .catch(() => {
          setPermission('unsupported');
        });
    }, 0);

    return () => window.clearTimeout(timer);
  }, [apiUrl]);

  useEffect(() => {
    const controller = new AbortController();
    // `apiRequest` renews a lapsed login once (the cookie is good for an hour); a 401 after that
    // is a login that did not come back: sign in again, back to this page.
    void apiRequest<BroadcastNotification[]>(apiUrl, '/api/v1/notifications/broadcasts', {
      signal: controller.signal,
    }).then((result) => {
      if (result.ok) {
        setBroadcasts(result.data);
        // Opening the inbox marks everything delivered so far as read and
        // clears the unread badge in the personal-shell nav.
        markBroadcastsSeen(result.data);
      } else if (result.kind === 'unauthenticated' && result.status === 401) {
        signInAgainHere();
      } else if (result.kind !== 'aborted') {
        setBroadcastError(t('publicApp.notifications.loadBroadcastsError'));
      }
    });
    return () => controller.abort();
  }, [apiUrl, t]);

  async function enableNotifications() {
    if (permission === 'unsupported' || busy) return;
    setBusy(true);
    setMessage(null);

    try {
      const nextPermission =
        Notification.permission === 'default'
          ? await Notification.requestPermission()
          : Notification.permission;
      setPermission(nextPermission);

      if (nextPermission !== 'granted') {
        setMessage(t('publicApp.notifications.msgNotEnabled'));
        return;
      }

      const keyResponse = await fetchRenewingLogin(
        apiUrl,
        '/api/v1/notifications/vapid-public-key',
        {
          credentials: 'include',
        },
      );
      if (!keyResponse.ok) throw new Error(t('publicApp.notifications.errKeysNotConfigured'));

      const { publicKey } = (await keyResponse.json()) as { publicKey: string };
      await dropForeignAddress(apiUrl);
      const registration = await workerReady();
      if (!registration) throw new Error(t('publicApp.notifications.errEnable'));
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToArrayBuffer(publicKey),
        }));

      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
        throw new Error(t('publicApp.notifications.errIncompleteSubscription'));
      }

      const response = await fetchRenewingLogin(apiUrl, '/api/v1/notifications/me/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: {
            p256dh: json.keys.p256dh,
            auth: json.keys.auth,
          },
        }),
      });

      if (response.status === 401) {
        throw new Error(t('publicApp.notifications.errSignInRequired'));
      }
      if (!response.ok) throw new Error(t('publicApp.notifications.errSaveSubscription'));

      setEnabled(true);
      setUnchecked(false);
      setMessage(t('publicApp.notifications.msgEnabled'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('publicApp.notifications.errEnable'));
    } finally {
      setBusy(false);
    }
  }

  async function disableNotifications() {
    if (busy) return;
    setBusy(true);
    setMessage(null);

    try {
      if (!(await turnOffPhoneAlerts(apiUrl))) {
        setMessage(t('publicApp.notifications.errDisable'));
        return;
      }
      setEnabled(false);
      setUnchecked(false);
      setMessage(t('publicApp.notifications.msgDisabled'));
    } finally {
      setBusy(false);
    }
  }

  const canEnable =
    permission !== 'unsupported' && permission !== 'denied' && !enabled && !unchecked;
  // Unchecked, the browser may still hold an address: "Turn off" stays open.
  const canDisable = enabled || unchecked;
  const statusText =
    permission === 'unsupported'
      ? t('publicApp.notifications.statusUnsupported')
      : permission === 'loading'
        ? t('publicApp.notifications.statusLoading')
        : unchecked
          ? t('publicApp.notifications.statusUnchecked')
          : enabled
            ? t('publicApp.notifications.statusEnabled')
            : permission === 'denied'
              ? t('publicApp.notifications.statusDenied')
              : permission === 'granted'
                ? t('publicApp.notifications.statusGranted')
                : t('publicApp.notifications.statusNeedsPermission');

  return (
    <section className="mx-auto flex w-full max-w-lg flex-col gap-6">
      <div className="rounded-lg border border-border bg-surface p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              {t('publicApp.notifications.deviceStatus')}
            </h2>
            <p className="mt-1 text-sm leading-6 text-muted">{statusText}</p>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              enabled ? 'bg-success/15 text-success' : 'bg-foreground/10 text-foreground-secondary'
            }`}
          >
            {enabled ? t('publicApp.notifications.enabled') : t('publicApp.notifications.off')}
          </span>
        </div>

        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <Button
            variant="primary"
            disabled={!canEnable || busy}
            loading={busy && canEnable}
            onClick={() => void enableNotifications()}
          >
            {t('publicApp.notifications.enable')}
          </Button>
          <button
            type="button"
            disabled={!canDisable || busy}
            onClick={() => void disableNotifications()}
            className="rounded-lg border border-border px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-background disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy && canDisable
              ? t('publicApp.notifications.disabling')
              : t('publicApp.notifications.disable')}
          </button>
        </div>

        {message && <p className="mt-4 text-sm text-muted">{message}</p>}
      </div>

      <section
        data-testid="broadcast-inbox"
        className="rounded-lg border border-border bg-surface p-4"
      >
        <h2 className="text-base font-semibold text-foreground">
          {t('publicApp.notifications.broadcastHistory')}
        </h2>
        {broadcastError ? (
          <p className="mt-3 text-sm text-danger">{broadcastError}</p>
        ) : broadcasts === null ? (
          <div data-testid="broadcast-inbox-loading" className="mt-4 space-y-3">
            <Skeleton className="h-20 w-full rounded-lg" />
            <Skeleton className="h-20 w-full rounded-lg" />
          </div>
        ) : broadcasts.length === 0 ? (
          <p className="mt-3 text-sm text-muted">{t('publicApp.notifications.noBroadcasts')}</p>
        ) : (
          <div className="mt-4 space-y-3">
            {broadcasts.map((broadcast) => (
              <article
                key={broadcast.id}
                className={`rounded-lg border p-3 ${severityClasses[broadcast.severity]}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="text-xs font-bold uppercase">
                    {t(`publicApp.notifications.${broadcast.severity}`)}
                  </span>
                  {broadcast.eventName && (
                    <span className="text-xs">
                      {t('publicApp.notifications.fromEvent', { event: broadcast.eventName })}
                    </span>
                  )}
                </div>
                <h3 className="mt-2 font-semibold">{broadcast.title}</h3>
                <p className="mt-1 text-sm">{broadcast.body}</p>
                <time dateTime={broadcast.createdAt} className="mt-2 block text-xs">
                  {formatInZone(
                    broadcast.createdAt,
                    broadcast.eventTimezone,
                    MESSAGE_TIME,
                    localeToBcp47(locale),
                  )}
                </time>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}
