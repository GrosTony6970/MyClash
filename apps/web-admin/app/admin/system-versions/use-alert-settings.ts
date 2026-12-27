import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';

const PATH = '/api/v1/admin/system/runtime-health/alert-settings';

export interface AlertSettings {
  enabled: boolean;
  recipientEmails: string[];
  emailLevel: 'warning' | 'critical';
  checkIntervalMinutes: number;
  cooldownMinutes: number;
  connWarnPct: number;
  connCritPct: number;
  redisWarnPct: number;
  redisCritPct: number;
  diskWarnPct: number;
  diskCritPct: number;
  queueBacklogWarn: number;
  queueBacklogCrit: number;
  updatedAt: string | null;
}

function useSettingsRead() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const r = await apiRequest<AlertSettings>(getPublicApiUrl(), PATH, { signal });
      if (r.ok) {
        setSettings(r.data);
        setLoadError(null);
        return;
      }
      const reason = failureMessage(
        r,
        t,
        t('admin.systemVersions.runtimeHealth.settings.loadError'),
      );
      // No message is the unmount.
      if (reason) setLoadError(reason);
    },
    [t],
  );

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load]);

  return { settings, setSettings, loadError, reload: () => void load() };
}

/**
 * The alert settings the card's form edits. `settings` stays null until a read answered: the form
 * saves every field, so a form drawn from anything else would replace the stored recipients.
 */
export function useAlertSettings() {
  const { t } = useI18n();
  const toast = useToast();
  const read = useSettingsRead();
  const { settings, setSettings } = read;
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!settings) return;
    setSaving(true);
    try {
      // UpdateAlertSettingsDto is a .strict() Zod schema — the ZodValidationPipe
      // rejects unknown keys, so the read-only `updatedAt` must never be sent.
      const { updatedAt: _omit, ...body } = settings;
      const r = await apiRequest<AlertSettings>(getPublicApiUrl(), PATH, { method: 'PUT', body });
      if (!r.ok) {
        const reason = failureMessage(
          r,
          t,
          t('admin.systemVersions.runtimeHealth.settings.saveError'),
        );
        if (reason) toast.error(reason);
        return;
      }
      setSettings(r.data);
      toast.success(t('admin.systemVersions.runtimeHealth.settings.saved'));
    } finally {
      setSaving(false);
    }
  }

  return { ...read, saving, save };
}
